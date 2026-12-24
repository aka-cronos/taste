// @vitest-environment node
import { resolve4, resolve6 } from 'node:dns/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page, saveLink } from '@/test/links'

vi.mock('node:dns/promises', () => ({ resolve4: vi.fn(), resolve6: vi.fn() }))
const fetcher = vi.fn()
const postUrl = 'https://x.com/designer/status/1234567890123456789'
const photo = 'https://pbs.twimg.com/media/Example.jpg:large'
const jpeg = new Uint8Array([255, 216, 255, 1])

beforeEach(() => {
  vi.stubGlobal('fetch', fetcher)
  fetcher.mockReset()
  vi.mocked(resolve4).mockResolvedValue(['93.184.216.34'])
  vi.mocked(resolve6).mockResolvedValue([])
})
afterEach(() => vi.unstubAllGlobals())

it('saves an X post with title, description and cover from its og: tags', async () => {
  fetcher
    .mockResolvedValueOnce(
      page(
        `<title>X</title>
          <meta property="og:title" content="Designer (@designer) on X" />
          <meta property="og:description" content="A poster &amp; its grid" />
          <meta property="og:image" content="${photo}" />`,
      ),
    )
    .mockResolvedValueOnce(
      new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }),
    )
  const {
    bucket,
    saved: { item },
  } = await saveLink(postUrl)
  expect(item).toMatchObject({
    description: 'A poster & its grid',
    image: { url: `/media/items/${item.id}` },
    sourceUrl: postUrl,
    title: 'Designer (@designer) on X',
  })
  expect(bucket.objects.get(`items/${item.id}`)).toEqual(jpeg)
  // The post page and its photo are the only requests: no oEmbed or third-party API.
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([postUrl, photo])
})
