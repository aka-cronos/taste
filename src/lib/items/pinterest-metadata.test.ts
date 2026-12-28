import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchPublicUrl, MAX_PAGE_BYTES } from '@/lib/items/fetch-url'
import { fetchLinkMetadata } from '@/lib/items/link-metadata'
import { page, saveLink } from '@/test/links'

const fetcher = vi.fn()
const pinUrl = 'https://www.pinterest.com/pin/99360735500167749/'
const thumbnail = 'https://i.pinimg.com/236x/a7/66/56/a76656e966b1.jpg'
const jpeg = new Uint8Array([255, 216, 255, 1])
const oembed = {
  thumbnail_url: thumbnail,
  title: 'Next stop: Pinterest!',
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetcher)
  fetcher.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

it.each([
  pinUrl,
  `${pinUrl}?utm_source=share`,
  'https://pinterest.com/pin/99360735500167749',
  'https://es.pinterest.com/pin/99360735500167749/',
  'https://www.pinterest.es/pin/99360735500167749/',
  'https://www.pinterest.co.uk/pin/99360735500167749/',
  'https://www.pinterest.com.mx/pin/99360735500167749/',
  'https://www.pinterest.com/pin/next-stop--99360735500167749/',
])(
  'saves %s with title and cover through the canonical pin oEmbed',
  async sourceUrl => {
    fetcher
      .mockResolvedValueOnce(Response.json(oembed))
      .mockResolvedValueOnce(
        new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }),
      )
    const { bucket, saved } = await saveLink(sourceUrl)
    expect(saved.item).toMatchObject({
      description: '',
      image: { url: `/media/items/${saved.item.id}` },
      sourceUrl,
      title: 'Next stop: Pinterest!',
    })
    expect(bucket.objects.get(`items/${saved.item.id}`)).toEqual(jpeg)
    const endpoint = new URL(fetcher.mock.calls[0]?.[0])
    expect(endpoint.origin + endpoint.pathname).toBe(
      'https://www.pinterest.com/oembed.json',
    )
    expect(Object.fromEntries(endpoint.searchParams)).toEqual({ url: pinUrl })
    expect(fetcher.mock.calls[1]?.[0]).toBe(thumbnail)
    expect(fetcher).toHaveBeenCalledTimes(2)
  },
)

it('keeps the cover of a pin whose title is blank', async () => {
  fetcher.mockResolvedValueOnce(Response.json({ ...oembed, title: ' ' }))
  expect(await fetchLinkMetadata(pinUrl, fetchPublicUrl)).toEqual({
    coverUrl: thumbnail,
    description: '',
    title: null,
  })
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it.each([
  () => new Response('Bad request', { status: 400 }),
  () => Response.json({ provider_name: 'Pinterest' }),
  () => Response.json({ ...oembed, description: 'x'.repeat(MAX_PAGE_BYTES) }),
])('falls back to the page og: tags when oEmbed fails (%#)', async response => {
  fetcher
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(
      page('<meta property="og:title" content="From the page">'),
    )
  expect(await fetchLinkMetadata(pinUrl, fetchPublicUrl)).toMatchObject({
    title: 'From the page',
  })
  expect(fetcher.mock.calls[1]?.[0]).toBe(pinUrl)
})

it('reads the og: tags of a pin page over the limit when oEmbed fails', async () => {
  fetcher
    .mockResolvedValueOnce(new Response('Blocked', { status: 429 }))
    .mockResolvedValueOnce(
      page(
        `<meta property="og:title" content="Big pin">${'x'.repeat(MAX_PAGE_BYTES)}`,
      ),
    )
  expect(await fetchLinkMetadata(pinUrl, fetchPublicUrl)).toMatchObject({
    title: 'Big pin',
  })
})

it('saves the link without metadata when oEmbed and the page both fail', async () => {
  fetcher
    .mockResolvedValueOnce(new Response('Blocked', { status: 429 }))
    .mockResolvedValueOnce(page('x'.repeat(MAX_PAGE_BYTES + 1)))
  const { saved } = await saveLink(pinUrl)
  expect(saved.item).toMatchObject({
    image: null,
    sourceUrl: pinUrl,
    title: null,
  })
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('keeps the title but never requests an unsafe thumbnail', async () => {
  fetcher.mockResolvedValueOnce(
    Response.json({ ...oembed, thumbnail_url: 'http://127.0.0.1/x.jpg' }),
  )
  const { saved } = await saveLink(pinUrl)
  expect(saved.item).toMatchObject({
    image: null,
    title: 'Next stop: Pinterest!',
  })
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it.each([
  'https://www.pinterest.com.evil.example/pin/99360735500167749/',
  'https://notpinterest.com/pin/99360735500167749/',
  'https://www.pinterest.com/kentbrew/',
  'https://www.pinterest.com/pin/create/button/',
])('reads the page directly for %s', async sourceUrl => {
  fetcher.mockResolvedValueOnce(page('<title>Page</title>'))
  expect(await fetchLinkMetadata(sourceUrl, fetchPublicUrl)).toMatchObject({
    title: 'Page',
  })
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([sourceUrl])
})
