// @vitest-environment node
import { resolve4, resolve6 } from 'node:dns/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchPublicUrl } from '@/lib/items/fetch-url'
import { IntakeError, intakeItem } from '@/lib/items/intake'
import { fetchLinkMetadata } from '@/lib/items/link-metadata'
import { publicItems } from '@/lib/items/store'
import { createTestD1 } from '@/test/d1'
import { fakeBucket, fakeImages } from '@/test/items'

vi.mock('node:dns/promises', () => ({ resolve4: vi.fn(), resolve6: vi.fn() }))
const fetcher = vi.fn()
const sourceUrl = 'https://example.com/reference'
const emptyMetadata = { coverUrl: undefined, description: '', title: null }

beforeEach(() => {
  vi.stubGlobal('fetch', fetcher)
  fetcher.mockReset()
  vi.clearAllMocks()
  vi.mocked(resolve4).mockResolvedValue(['93.184.216.34'])
  vi.mocked(resolve6).mockResolvedValue([])
})
afterEach(() => vi.unstubAllGlobals())

it.each([301, 302, 307, 308, 403, 404, 429, 500])(
  'publishes and deduplicates an ordinary link despite HTTP %s, preserving user content',
  async status => {
    const { db } = createTestD1()
    const bucket = fakeBucket()
    fetcher.mockResolvedValueOnce(
      new Response(null, {
        headers: { location: 'http://127.0.0.1/private' },
        status,
      }),
    )
    const input = {
      by: 'owner' as const,
      description: 'My description',
      note: 'My note',
      sourceUrl,
      tags: [' Reference '],
      title: 'My title',
      type: 'link' as const,
    }
    const result = await intakeItem(
      { storage: { bucket, db, images: fakeImages() } },
      input,
    )
    expect(await publicItems(db).get(result.item.id)).toMatchObject({
      description: 'My description',
      note: 'My note',
      sourceUrl,
      tags: ['reference'],
      title: 'My title',
      type: 'link',
    })
    const duplicate = await intakeItem(
      { storage: { bucket, db, images: fakeImages() } },
      { ...input, tags: ['new'] },
    )
    expect(duplicate.duplicate).toBe(true)
    expect(duplicate.item.tags).toEqual(['new', 'reference'])
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual' })
    expect(bucket.put).not.toHaveBeenCalled()
  },
)

it('publishes a URL-only link with no user title or description', async () => {
  const { db } = createTestD1()
  const bucket = fakeBucket()
  fetcher.mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'))
  const result = await intakeItem(
    { storage: { bucket, db, images: fakeImages() } },
    {
      by: 'owner',
      sourceUrl,
      tags: ['reference'],
      type: 'link',
    },
  )
  expect(await publicItems(db).get(result.item.id)).toMatchObject({
    description: '',
    sourceUrl,
    tags: ['reference'],
    title: null,
    type: 'link',
  })
})

it.each([
  () =>
    new Response('Not HTML', {
      headers: { 'content-type': 'application/json' },
    }),
  () =>
    new Response('x'.repeat(1024 * 1024 + 1), {
      headers: { 'content-type': 'text/html' },
    }),
])('ignores unusable or oversized pages (%#)', async response => {
  fetcher.mockResolvedValueOnce(response())
  expect(await fetchLinkMetadata(sourceUrl, fetchPublicUrl)).toEqual(
    emptyMetadata,
  )
})

it('allows unresolved domains without making an outgoing request', async () => {
  vi.mocked(resolve4).mockRejectedValueOnce(new Error('DNS unavailable'))
  expect(await fetchLinkMetadata(sourceUrl, fetchPublicUrl)).toEqual(
    emptyMetadata,
  )
  expect(fetcher).not.toHaveBeenCalled()
})

it.each([
  'http://127.0.0.1/private',
  'https://user:pass@example.com/',
  'file:///etc/passwd',
])('still rejects unsafe source %s', async url => {
  await expect(fetchLinkMetadata(url, fetchPublicUrl)).rejects.toThrow('public')
  expect(fetcher).not.toHaveBeenCalled()
})

it('rejects private DNS answers as unreachable before fetching or saving the item', async () => {
  const { db } = createTestD1()
  const bucket = fakeBucket()
  vi.mocked(resolve6).mockResolvedValueOnce(['::1'])
  const attempt = intakeItem(
    { storage: { bucket, db, images: fakeImages() } },
    { by: 'owner', sourceUrl, type: 'link' },
  )
  await expect(attempt).rejects.toBeInstanceOf(IntakeError)
  await expect(attempt).rejects.toMatchObject({
    message: expect.stringContaining('public addresses'),
    reason: 'unreachable',
  })
  expect(fetcher).not.toHaveBeenCalled()
  expect(bucket.put).not.toHaveBeenCalled()
  expect((await publicItems(db).list({})).items).toHaveLength(0)
})
