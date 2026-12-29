import { resolve4, resolve6 } from 'node:dns/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchPublicUrl, MAX_PAGE_BYTES } from '@/lib/items/fetch-url'
import { IntakeError, intakeItem } from '@/lib/items/intake'
import { MAX_IMAGE_BYTES } from '@/lib/items/intake-schema'
import { fetchLinkMetadata } from '@/lib/items/link-metadata'
import { publicItems } from '@/lib/items/store'
import { createTestD1 } from '@/test/d1'
import { fakeBucket, fakeImages } from '@/test/items'
import { page, saveLink } from '@/test/links'

const fetcher = vi.fn()
const sourceUrl = 'https://example.com/reference'
const emptyMetadata = { coverUrl: undefined, description: '', title: null }

beforeEach(() => {
  vi.stubGlobal('fetch', fetcher)
  fetcher.mockReset()
  vi.clearAllMocks()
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
    new Response('x'.repeat(MAX_PAGE_BYTES + 1), {
      headers: { 'content-type': 'text/html' },
    }),
])('ignores pages with no usable metadata (%#)', async response => {
  fetcher.mockResolvedValueOnce(response())
  expect(await fetchLinkMetadata(sourceUrl, fetchPublicUrl)).toEqual(
    emptyMetadata,
  )
})

it('saves a page over the limit with the metadata found before it', async () => {
  const jpeg = new Uint8Array([255, 216, 255, 1])
  fetcher
    .mockResolvedValueOnce(
      page(
        `<meta property="og:title" content="A long thread">
        <meta property="og:description" content="Its first post">
        <meta property="og:image" content="/cover.jpg">
        ${'x'.repeat(MAX_PAGE_BYTES)}`,
      ),
    )
    .mockResolvedValueOnce(
      new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }),
    )
  const { bucket, saved } = await saveLink(sourceUrl)
  expect(saved.item).toMatchObject({
    description: 'Its first post',
    image: { url: `/media/items/${saved.item.id}` },
    title: 'A long thread',
  })
  expect(bucket.objects.get(`items/${saved.item.id}`)).toEqual(jpeg)
  expect(fetcher.mock.calls[1]?.[0]).toBe('https://example.com/cover.jpg')
})

it('saves the link without a cover over the image limit', async () => {
  const image = new Uint8Array(MAX_IMAGE_BYTES + 1)
  image.set([255, 216, 255])
  fetcher
    .mockResolvedValueOnce(
      page(
        '<title>Big cover</title><meta property="og:image" content="/cover.jpg">',
      ),
    )
    .mockResolvedValueOnce(
      new Response(image, { headers: { 'content-type': 'image/jpeg' } }),
    )
  const { bucket, saved } = await saveLink(sourceUrl)
  expect(saved.item).toMatchObject({ image: null, title: 'Big cover' })
  expect(bucket.put).not.toHaveBeenCalled()
})

it('drops a character split by the page limit', async () => {
  const start = '<title>'
  const text = 'Art'
  const spaces = ' '.repeat(MAX_PAGE_BYTES - start.length - text.length - 2)
  fetcher.mockResolvedValueOnce(
    new Response(`${start}${spaces}${text}🎨</title>`, {
      headers: { 'content-type': 'text/html' },
    }),
  )
  expect(await fetchLinkMetadata(sourceUrl, fetchPublicUrl)).toMatchObject({
    title: 'Art',
  })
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
