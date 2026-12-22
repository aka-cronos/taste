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

it('saves the link without metadata when oEmbed and the page both fail', async () => {
  fetcher
    .mockResolvedValueOnce(new Response('Blocked', { status: 429 }))
    .mockResolvedValueOnce(page('x'.repeat(1024 * 1024 + 1)))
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
