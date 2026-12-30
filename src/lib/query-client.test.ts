import { MutationObserver, QueryObserver } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { getBootstrap } from '@/lib/bootstrap'
import { bootstrapKey, bootstrapQuery } from '@/lib/bootstrap-query'
import { createQueryClient } from '@/lib/query-client'

vi.mock('@/lib/bootstrap', () => ({ getBootstrap: vi.fn() }))

function setup() {
  const router = {
    clearCache: vi.fn(),
    invalidate: vi.fn().mockResolvedValue(undefined),
  }
  const client = createQueryClient(() => router)
  client.setQueryData(bootstrapKey, {
    contactUrl: 'https://example.com',
    inboxCount: 2,
    inboxMemoryCount: 0,
    owner: { email: 'owner@example.com', image: null, name: 'Owner' },
  })
  client.setQueryData(['owner', 'owner@example.com', 'inbox'], 'private')
  client.setQueryData(['public', 'gallery'], 'public')
  return { client, router }
}

it('ends the session once when a mutation returns 401 and preserves public data', async () => {
  const { client, router } = setup()
  const error = new Response('Sign in as the owner to do this.', {
    status: 401,
  })
  const mutation = new MutationObserver(client, {
    mutationFn: () => Promise.reject(error),
  })
  await expect(mutation.mutate()).rejects.toBe(error)
  expect(client.getQueryData(bootstrapKey)).toEqual({
    contactUrl: 'https://example.com',
    inboxCount: 0,
    inboxMemoryCount: 0,
    owner: null,
  })
  expect(client.getQueryCache().findAll({ queryKey: ['owner'] })).toHaveLength(
    0,
  )
  expect(client.getQueryData(['public', 'gallery'])).toBe('public')
  expect(router.clearCache).toHaveBeenCalledOnce()
  expect(router.invalidate).toHaveBeenCalledOnce()
  client.clear()
})

it('leaves the session and fresh data alone after a non-401 mutation failure', async () => {
  const { client, router } = setup()
  const mutation = new MutationObserver(client, {
    mutationFn: () => Promise.reject(new Error('Offline')),
  })
  await expect(mutation.mutate()).rejects.toThrow('Offline')
  expect(client.getQueryData(bootstrapKey)).toMatchObject({
    inboxCount: 2,
    inboxMemoryCount: 0,
    owner: { email: 'owner@example.com' },
  })
  expect(client.getQueryState(['public', 'gallery'])?.isInvalidated).toBe(false)
  expect(router.invalidate).not.toHaveBeenCalled()
  client.clear()
})

it('refreshes active queries and marks inactive data stale before a mutation resolves', async () => {
  const { client, router } = setup()
  const queryFn = vi.fn().mockResolvedValue('fresh')
  const observer = new QueryObserver(client, {
    queryFn,
    queryKey: ['public', 'gallery'],
  })
  const unsubscribe = observer.subscribe(() => undefined)
  const mutation = new MutationObserver(client, {
    mutationFn: () => Promise.resolve(3),
  })
  expect(await mutation.mutate()).toBe(3)
  expect(observer.getCurrentResult().data).toBe('fresh')
  expect(queryFn).toHaveBeenCalledOnce()
  expect(
    client.getQueryState(['owner', 'owner@example.com', 'inbox'])
      ?.isInvalidated,
  ).toBe(true)
  expect(router.invalidate).toHaveBeenCalledOnce()
  expect(mutation.getCurrentResult().isPending).toBe(false)
  unsubscribe()
  client.clear()
})

it('keeps a successful server write successful when the router refresh fails', async () => {
  const { client, router } = setup()
  router.invalidate.mockRejectedValueOnce(new Error('Route offline'))
  const mutation = new MutationObserver(client, {
    mutationFn: () => Promise.resolve(1),
  })
  await expect(mutation.mutate()).resolves.toBe(1)
  expect(router.invalidate).toHaveBeenCalledOnce()
  client.clear()
})

it('preserves the new owners authoritative bootstrap when replacing an owner', async () => {
  const { client, router } = setup()
  vi.mocked(getBootstrap).mockResolvedValueOnce({
    contactUrl: 'https://example.com',
    inboxCount: 2,
    inboxMemoryCount: 0,
    owner: { email: 'owner@example.com', image: null, name: 'First' },
  })
  await client.fetchQuery({ ...bootstrapQuery(), staleTime: 0 })
  const next = {
    contactUrl: 'https://example.com',
    inboxCount: 7,
    inboxMemoryCount: 0,
    owner: { email: 'next@example.com', image: null, name: 'Next' },
  }
  vi.mocked(getBootstrap).mockResolvedValueOnce(next)
  await client.fetchQuery({ ...bootstrapQuery(), staleTime: 0 })
  expect(client.getQueryData(bootstrapKey)).toEqual(next)
  expect(client.getQueryCache().findAll({ queryKey: ['owner'] })).toHaveLength(
    0,
  )
  expect(router.clearCache).toHaveBeenCalledOnce()
  expect(router.invalidate).toHaveBeenCalledOnce()
  client.clear()
})

it.each([
  {
    data: new Response('<p>Proxy page</p>'),
    name: 'a response that is not JSON',
  },
  { data: { owner: {} }, name: 'an owner without an email' },
  {
    data: { owner: { email: '', image: null, name: 'Owner' } },
    name: 'an owner with an empty email',
  },
  {
    data: { owner: { email: 42, image: null, name: 'Owner' } },
    name: 'an owner whose email is not a string',
  },
  {
    data: { owner: { email: 'owner@example.com', image: null } },
    name: 'an owner without a name',
  },
])('ends the session when bootstrap succeeds with $name', async ({ data }) => {
  const { client, router } = setup()
  await client.fetchQuery({
    queryFn: () => Promise.resolve(data),
    queryKey: bootstrapKey,
    staleTime: 0,
  })
  expect(client.getQueryData(bootstrapKey)).toEqual({
    contactUrl: null,
    inboxCount: 0,
    inboxMemoryCount: 0,
    owner: null,
  })
  expect(client.getQueryCache().findAll({ queryKey: ['owner'] })).toHaveLength(
    0,
  )
  expect(client.getQueryData(['public', 'gallery'])).toBe('public')
  expect(router.clearCache).toHaveBeenCalledOnce()
  expect(router.invalidate).toHaveBeenCalledOnce()
  client.clear()
})

it('keeps the mutation pending until router refresh finishes', async () => {
  const { client, router } = setup()
  let finish!: () => void
  router.invalidate.mockImplementationOnce(
    () =>
      new Promise<void>(resolve => {
        finish = resolve
      }),
  )
  const mutation = new MutationObserver(client, {
    mutationFn: () => Promise.resolve(1),
  })
  const result = mutation.mutate()
  await vi.waitFor(() => expect(router.invalidate).toHaveBeenCalledOnce())
  expect(mutation.getCurrentResult().isPending).toBe(true)
  finish()
  await expect(result).resolves.toBe(1)
  expect(mutation.getCurrentResult().isPending).toBe(false)
  client.clear()
})

it('cancels a stale read before refetching and ignores its late response after a write', async () => {
  const { client } = setup()
  let completeOld!: (value: string) => void
  const queryFn = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<string>(resolve => {
          completeOld = resolve
        }),
    )
    .mockResolvedValue('new')
  const observer = new QueryObserver(client, {
    queryKey: ['public', 'pending'],
    queryFn,
  })
  const unsubscribe = observer.subscribe(() => undefined)
  const mutation = new MutationObserver(client, {
    mutationFn: () => Promise.resolve(1),
  })
  await mutation.mutate()
  completeOld('old')
  await Promise.resolve()
  expect(observer.getCurrentResult().data).toBe('new')
  expect(queryFn).toHaveBeenCalledTimes(2)
  unsubscribe()
  client.clear()
})

it('does not refresh queries or routes for server field validation errors', async () => {
  const { client, router } = setup()
  const cancel = vi.spyOn(client, 'cancelQueries')
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const result = { fieldErrors: { url: 'Invalid URL.' } }
  const mutation = new MutationObserver(client, {
    mutationFn: () => Promise.resolve(result),
  })

  await expect(mutation.mutate()).resolves.toBe(result)

  expect(cancel).not.toHaveBeenCalled()
  expect(invalidate).not.toHaveBeenCalled()
  expect(router.invalidate).not.toHaveBeenCalled()
  client.clear()
})
