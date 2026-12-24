// @vitest-environment node
import { resolve4, resolve6 } from 'node:dns/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchPublicUrl } from '@/lib/items/fetch-url'
import { intakeItem } from '@/lib/items/intake'
import { fetchLinkMetadata } from '@/lib/items/link-metadata'
import { createTestD1 } from '@/test/d1'
import { fakeBucket, fakeImages } from '@/test/items'

vi.mock('node:dns/promises', () => ({ resolve4: vi.fn(), resolve6: vi.fn() }))
const fetcher = vi.fn()
const videoUrl = 'https://vimeo.com/76979871'
const thumbnail = 'https://i.vimeocdn.com/video/452001751-d_1280?region=us'
const jpeg = new Uint8Array([255, 216, 255, 1])
const oembed = {
  description: 'A quick rundown',
  thumbnail_url: thumbnail,
  title: 'The New Vimeo Player',
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetcher)
  fetcher.mockReset()
  vi.mocked(resolve4).mockReset().mockResolvedValue(['93.184.216.34'])
  vi.mocked(resolve6).mockReset().mockResolvedValue([])
})
afterEach(() => vi.unstubAllGlobals())

async function saveLink(sourceUrl: string) {
  const { db } = createTestD1()
  const bucket = fakeBucket()
  const saved = await intakeItem(
    { fetchUrl: fetchPublicUrl, storage: { bucket, db, images: fakeImages() } },
    { by: 'owner', sourceUrl, type: 'link' },
  )
  return { bucket, saved }
}

function page(head: string) {
  return new Response(`<html><head>${head}</head></html>`, {
    headers: { 'content-type': 'text/html' },
  })
}

it.each([
  [videoUrl, videoUrl],
  [`${videoUrl}?share=copy`, videoUrl],
  ['https://vimeo.com./76979871', videoUrl],
  ['https://www.vimeo.com/76979871/', 'https://www.vimeo.com/76979871/'],
  [`${videoUrl}/ab12cd34ef`, `${videoUrl}/ab12cd34ef`],
  [
    'https://vimeo.com/channels/staffpicks/76979871',
    'https://vimeo.com/channels/staffpicks/76979871',
  ],
  [
    'https://vimeo.com/groups/shortfilms/videos/76979871',
    'https://vimeo.com/groups/shortfilms/videos/76979871',
  ],
  [
    'https://player.vimeo.com/video/76979871?h=ab12cd34ef&autoplay=1',
    'https://player.vimeo.com/video/76979871?h=ab12cd34ef',
  ],
])(
  'saves %s with title, description and cover through oEmbed',
  async (sourceUrl, requestedUrl) => {
    fetcher
      .mockResolvedValueOnce(Response.json(oembed))
      .mockResolvedValueOnce(
        new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }),
      )
    const { bucket, saved } = await saveLink(sourceUrl)
    expect(saved.item).toMatchObject({
      description: 'A quick rundown',
      image: { url: `/media/items/${saved.item.id}` },
      sourceUrl,
      title: 'The New Vimeo Player',
    })
    expect(bucket.objects.get(`items/${saved.item.id}`)).toEqual(jpeg)
    const endpoint = new URL(fetcher.mock.calls[0]?.[0])
    expect(endpoint.origin + endpoint.pathname).toBe(
      'https://vimeo.com/api/oembed.json',
    )
    expect(Object.fromEntries(endpoint.searchParams)).toEqual({
      url: requestedUrl,
      width: '1280',
    })
    expect(fetcher.mock.calls[1]?.[0]).toBe(thumbnail)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(
      fetcher.mock.calls.every(([, options]) => options.redirect === 'manual'),
    ).toBe(true)
  },
)

it.each([
  () => new Response('404 Not Found', { status: 404 }),
  () => new Response('Blocked', { status: 429 }),
  () => Response.redirect('http://127.0.0.1', 302),
  () => new Response('{', { headers: { 'content-type': 'application/json' } }),
  () => page('<title>Verify you are human</title>'),
  () => Response.json(null),
  () => Response.json({}),
  () => Response.json({ description: 'Only a description', title: 123 }),
])('falls back to the page og: tags when oEmbed fails (%#)', async response => {
  fetcher
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(
      page(
        '<meta property="og:title" content="From the page"><meta property="og:image" content="/cover.jpg">',
      ),
    )
  expect(await fetchLinkMetadata(videoUrl, fetchPublicUrl)).toEqual({
    coverUrl: 'https://vimeo.com/cover.jpg',
    description: '',
    title: 'From the page',
  })
  expect(fetcher.mock.calls[1]?.[0]).toBe(videoUrl)
})

it('saves the link without metadata when oEmbed and the page both fail', async () => {
  fetcher
    .mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'))
    .mockResolvedValueOnce(new Response('Blocked', { status: 403 }))
  const { saved } = await saveLink(videoUrl)
  expect(saved.item).toMatchObject({
    description: '',
    image: null,
    sourceUrl: videoUrl,
    title: null,
  })
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('rejects the link when the fallback page resolves to a private address', async () => {
  vi.mocked(resolve4)
    .mockResolvedValueOnce(['93.184.216.34'])
    .mockResolvedValueOnce(['10.0.0.1'])
  fetcher.mockResolvedValueOnce(new Response('Blocked', { status: 403 }))
  await expect(saveLink(videoUrl)).rejects.toMatchObject({
    reason: 'unreachable',
  })
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('keeps the title but never requests an unsafe thumbnail', async () => {
  fetcher.mockResolvedValueOnce(
    Response.json({ ...oembed, thumbnail_url: 'http://169.254.169.254/x.jpg' }),
  )
  const { saved } = await saveLink(videoUrl)
  expect(saved.item).toMatchObject({
    image: null,
    title: 'The New Vimeo Player',
  })
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('bounds the oEmbed description', async () => {
  fetcher.mockResolvedValueOnce(
    Response.json({ ...oembed, description: 'x'.repeat(11_000) }),
  )
  const metadata = await fetchLinkMetadata(videoUrl, fetchPublicUrl)
  expect(metadata.description).toHaveLength(10_000)
})

it.each([
  'https://vimeo.com.evil.example/76979871',
  'https://vimeo.com/features/video-player',
  'https://vimeo.com/staff',
])('reads the page directly for %s', async sourceUrl => {
  fetcher.mockResolvedValueOnce(page('<title>Page</title>'))
  expect(await fetchLinkMetadata(sourceUrl, fetchPublicUrl)).toMatchObject({
    title: 'Page',
  })
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([sourceUrl])
})
