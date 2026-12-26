import type { QueryClient } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'
import { authClient } from '@/lib/auth/client'
import { getBootstrap } from '@/lib/bootstrap'
import { bootstrapQuery } from '@/lib/queries'
import { bootstrapKey } from '@/lib/query-client'
import { Route } from '@/routes/__root'
import { createAppRouter, renderRouter } from '@/test/router'

vi.mock('sonner', () => ({ Toaster: () => null, toast: { error: vi.fn() } }))

vi.mock('@/lib/auth/client', () => ({
  authClient: { signOut: vi.fn(), signIn: { social: vi.fn() } },
}))

vi.mock('@/lib/request-origin', () => ({
  getRequestOrigin: () => 'https://taste.example',
}))

const owner = { email: 'owner@example.com', image: null, name: 'Owner' }
const bootstrap = {
  contactUrl: 'https://example.com',
  inboxCount: 2,
  inboxMemoryCount: 0,
  owner,
}
const clients: QueryClient[] = []

afterEach(() => {
  cleanup()
  for (const client of clients.splice(0)) {
    client.clear()
  }
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

async function setup(loadBootstrap = false) {
  const router = createAppRouter({
    root: {
      beforeLoad: loadBootstrap ? Route.options.beforeLoad : undefined,
      component: Route.options.component,
    },
    routes: { '/': {}, '/inbox': {} },
  })
  const client = router.options.context.queryClient
  clients.push(client)
  vi.mocked(getBootstrap).mockResolvedValue(bootstrap)
  await client.fetchQuery(bootstrapQuery())
  client.setQueryData(['owner', owner.email, 'inbox'], 'private')
  client.setQueryData(['public', 'gallery'], 'public')
  await renderRouter(router)
  fireEvent.click(await screen.findByRole('link', { name: 'Settings' }))
  await screen.findByRole('button', { name: 'Sign out' })
  return { client, router }
}

it('owns sign-out pending through refresh, prevents duplicate clicks, and resets the session once', async () => {
  const { client, router } = await setup()
  const clearCache = vi.spyOn(router, 'clearCache')
  let finishSignOut!: () => void
  vi.mocked(authClient.signOut).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finishSignOut = () => resolve({ data: { success: true }, error: null })
      }),
  )
  let finishRefresh!: () => void
  vi.mocked(getBootstrap)
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finishRefresh = () =>
            resolve({ ...bootstrap, inboxCount: 0, owner: null })
        }),
    )
    .mockResolvedValue({ ...bootstrap, inboxCount: 0, owner: null })

  const button = screen.getByRole('button', { name: 'Sign out' })
  fireEvent.click(button)
  fireEvent.click(button)
  await waitFor(() => expect(authClient.signOut).toHaveBeenCalledOnce())
  expect(button.hasAttribute('disabled')).toBe(true)
  expect(client.isMutating()).toBe(1)
  expect(client.getQueryData(bootstrapKey)).toMatchObject({ owner })

  await act(() => finishSignOut())
  await waitFor(() => expect(finishRefresh).toBeTypeOf('function'))
  expect(client.getQueryData(bootstrapKey)).toEqual({
    ...bootstrap,
    inboxCount: 0,
    inboxMemoryCount: 0,
    owner: null,
  })
  expect(client.getQueryCache().findAll({ queryKey: ['owner'] })).toHaveLength(
    0,
  )
  expect(client.getQueryData(['public', 'gallery'])).toBe('public')
  expect(client.isMutating()).toBe(1)
  expect(
    screen.getByRole('button', { name: 'Sign in' }).hasAttribute('disabled'),
  ).toBe(true)

  await act(() => finishRefresh())
  await waitFor(() => expect(client.isMutating()).toBe(0))
  expect(clearCache).toHaveBeenCalledOnce()
  expect(
    screen.getByRole('button', { name: 'Sign in' }).hasAttribute('disabled'),
  ).toBe(false)
})

it('preserves the session on sign-out failure and allows a successful retry', async () => {
  const { client, router } = await setup()
  const clearCache = vi.spyOn(router, 'clearCache')
  vi.mocked(authClient.signOut).mockRejectedValueOnce(new Error('Offline'))
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      'Could not sign out. Please try again.',
    ),
  )
  await waitFor(() => expect(client.isMutating()).toBe(0))
  expect(client.getQueryData(bootstrapKey)).toEqual(bootstrap)
  expect(client.getQueryData(['owner', owner.email, 'inbox'])).toBe('private')
  expect(clearCache).not.toHaveBeenCalled()
  expect(
    screen.getByRole('button', { name: 'Sign out' }).hasAttribute('disabled'),
  ).toBe(false)

  vi.mocked(authClient.signOut).mockResolvedValueOnce({
    data: { success: true },
    error: null,
  })
  vi.mocked(getBootstrap).mockResolvedValue({
    ...bootstrap,
    inboxCount: 0,
    inboxMemoryCount: 0,
    owner: null,
  })
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  await screen.findByRole('button', { name: 'Sign in' })
  await waitFor(() => expect(client.isMutating()).toBe(0))
  expect(authClient.signOut).toHaveBeenCalledTimes(2)
  expect(authClient.signOut).toHaveBeenLastCalledWith({
    fetchOptions: { throw: true },
  })
  expect(client.getMutationCache().getAll().at(-1)?.state.status).toBe(
    'success',
  )
  expect(clearCache).toHaveBeenCalledOnce()
})

it('clears private data after accepted sign-out even when bootstrap refresh fails', async () => {
  const { client, router } = await setup()
  const clearCache = vi.spyOn(router, 'clearCache')
  vi.mocked(authClient.signOut).mockResolvedValueOnce({
    data: { success: true },
    error: null,
  })
  vi.mocked(getBootstrap).mockRejectedValue(new Error('Refresh offline'))
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  await screen.findByRole('button', { name: 'Sign in' })
  await waitFor(() => expect(client.isMutating()).toBe(0))
  expect(client.getQueryData(bootstrapKey)).toEqual({
    ...bootstrap,
    inboxCount: 0,
    inboxMemoryCount: 0,
    owner: null,
  })
  expect(client.getQueryCache().findAll({ queryKey: ['owner'] })).toHaveLength(
    0,
  )
  expect(clearCache).toHaveBeenCalledOnce()
  expect(client.getMutationCache().getAll().at(-1)?.state.status).toBe(
    'success',
  )
})

it('does not abort the bootstrap fetch started by the post-sign-out route reload', async () => {
  const { client, router } = await setup(true)
  const ownerAborted = vi.fn()
  let finishOwner!: (value: string) => void
  const pendingOwner = client
    .fetchQuery({
      queryKey: ['owner', owner.email, 'pending'],
      queryFn: ({ signal }) => {
        signal.addEventListener('abort', ownerAborted)
        return new Promise<string>(resolve => {
          finishOwner = resolve
        })
      },
    })
    .catch(() => undefined)
  client.setQueryDefaults(bootstrapKey, { staleTime: 0 })
  const invalidate = vi.spyOn(router, 'invalidate')
  const aborted = vi.fn()
  let finishReload!: () => void
  vi.mocked(authClient.signOut).mockResolvedValueOnce({
    data: { success: true },
    error: null,
  })
  vi.mocked(getBootstrap)
    .mockImplementationOnce(({ signal } = {}) => {
      signal?.addEventListener('abort', aborted)
      return new Promise(resolve => {
        finishReload = () =>
          resolve({ ...bootstrap, inboxCount: 0, owner: null })
      })
    })
    .mockResolvedValue({ ...bootstrap, inboxCount: 0, owner: null })

  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  await waitFor(() => expect(finishReload).toBeTypeOf('function'))
  await act(async () => undefined)
  expect(aborted).not.toHaveBeenCalled()
  expect(ownerAborted).toHaveBeenCalledOnce()
  expect(client.isMutating()).toBe(1)

  await act(() => finishReload())
  finishOwner('late private response')
  await pendingOwner
  await waitFor(() => expect(client.isMutating()).toBe(0))
  expect(invalidate).toHaveBeenCalledOnce()
  expect(router.state.matches.every(match => match.status === 'success')).toBe(
    true,
  )
  expect(client.getQueryCache().findAll({ queryKey: ['owner'] })).toHaveLength(
    0,
  )
  expect(client.getQueryData(bootstrapKey)).toMatchObject({ owner: null })
})

async function setupVisitor() {
  const router = createAppRouter({
    root: { component: Route.options.component },
    routes: { '/': {} },
  })
  const client = router.options.context.queryClient
  clients.push(client)
  vi.mocked(getBootstrap).mockResolvedValue({ ...bootstrap, owner: null })
  await client.fetchQuery(bootstrapQuery())
  await renderRouter(router)
  return screen.getByRole('button', { name: 'Sign in' })
}

it('starts the Google flow from Sign in and holds the button meanwhile', async () => {
  let finish!: () => void
  vi.mocked(authClient.signIn.social).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = () => resolve({ data: null, error: null })
      }),
  )
  const button = await setupVisitor()
  fireEvent.click(button)
  await waitFor(() =>
    expect(authClient.signIn.social).toHaveBeenCalledExactlyOnceWith({
      callbackURL: '/',
      errorCallbackURL: '/',
      provider: 'google',
    }),
  )
  expect(button.hasAttribute('disabled')).toBe(true)
  await act(() => finish())
  expect(button.hasAttribute('disabled')).toBe(false)
})

it('offers a reload when the sign-in code cannot load, and clears it on a retry', async () => {
  vi.doMock('@/lib/auth/client', () => {
    throw new Error('Offline')
  })
  vi.resetModules()
  const button = await setupVisitor()
  fireEvent.click(button)
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('Could not start the sign-in.')
  expect(within(alert).getByRole('button', { name: 'Reload' })).toBeTruthy()
  expect(button.hasAttribute('disabled')).toBe(false)

  vi.doMock('@/lib/auth/client', () => ({ authClient }))
  vi.resetModules()
  vi.mocked(authClient.signIn.social).mockResolvedValueOnce({
    data: null,
    error: null,
  })
  fireEvent.click(button)
  await waitFor(() => expect(authClient.signIn.social).toHaveBeenCalledOnce())
  expect(screen.queryByRole('alert')).toBeNull()
})
