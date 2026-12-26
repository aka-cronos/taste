import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'
import { waitForHydration } from './support/hydration'
import { callTool, mcpAccessToken, toolData } from './support/mcp'
import { file } from './support/media-file'
import { ownedInboxWriterTest, waitForItemInteractivity } from './support/owned'

const DISCARDED = /discarded/iu
const MB = 1024 * 1024

const mediaSchema = z.object({
  displayUrl: z.url().optional(),
  kind: z.enum(['image', 'video']),
  previewUrl: z.url().optional(),
  url: z.url(),
})
const itemSchema = z.object({
  id: z.string(),
  image: z.object({ url: z.url() }).nullable(),
  media: z.array(mediaSchema),
  sourceUrl: z.string().nullable(),
})
const savedSchema = z.object({ duplicate: z.boolean(), item: itemSchema })
type ToolResponse = Awaited<ReturnType<typeof callTool>>

interface Client {
  call: (name: string, args?: Record<string, unknown>) => Promise<ToolResponse>
  save: (
    media: unknown[],
    fields?: Record<string, unknown>,
  ) => Promise<z.infer<typeof savedSchema>>
  title: string
}

const test = ownedInboxWriterTest.extend<{ client: Client }>({
  client: async ({ app, browser, screen, ownedPaths }, use) => {
    const token = await mcpAccessToken({ app, browser, screen })
    const title = `Media e2e ${randomUUID()}`
    const call: Client['call'] = (name, args) =>
      callTool(app, token, name, args)
    await use({
      call,
      save: async (media, fields) => {
        const saved = expect(
          toolData(
            await call('save_item', {
              description: title,
              media,
              title,
              type: 'image',
              ...fields,
            }),
          ),
        ).toMatchSchema(savedSchema)
        if (!saved.duplicate) {
          ownedPaths.push(`/items/${saved.item.id}`)
        }
        return saved
      },
      title,
    })
  },
})

const source = () => `https://x.com/example/status/${randomUUID()}`

function mediaUrls(item: z.infer<typeof itemSchema>) {
  return item.media
    .flatMap(media => [media.url, media.previewUrl, media.displayUrl])
    .filter(url => url !== undefined)
}

describe('MCP multi-media storage and MP4 byte ranges', {
  session: 'owner',
}, () => {
  test('saves up to 10 ordered photos/GIF/MP4 files to R2 and removes all files on delete', async ({
    app,
    browser,
    client,
    ownedPaths,
    screen,
  }) => {
    const sourceUrl = source()
    const files = [
      file('image/png'),
      file('image/png'),
      file('image/gif', 3 * MB + 100),
      file('video/mp4', 3 * MB + 100),
      ...Array.from({ length: 6 }, () => file('image/png')),
    ]
    const { item, duplicate } = await client.save(files, { sourceUrl })
    const read = expect(
      toolData(await client.call('get_item', { id: item.id })),
    ).toMatchSchema(itemSchema)
    const cookie = (await browser.cookies())
      .map(({ name, value }) => `${name}=${value}`)
      .join('; ')
    const stored = await Promise.all(
      read.media.map(async media => {
        const response = await fetch(media.url, { headers: { cookie } })
        expect(response.status).toBe(200)
        return {
          base64: Buffer.from(await response.arrayBuffer()).toString('base64'),
          contentType: response.headers.get('content-type'),
        }
      }),
    )
    expect(duplicate).toBe(false)
    expect(read.sourceUrl).toBe(sourceUrl)
    expect(read.image?.url).toBe(read.media[0]?.url)
    expect(stored).toEqual(files)

    await app.open(`/items/${item.id}`)
    await waitForItemInteractivity(browser)
    await screen.getByRole('button', 'Delete item').tap()
    await screen.getByRole('button', 'Delete permanently').tap()
    await screen.getByRole('button', 'Add item').waitFor()
    ownedPaths.pop()

    const urls = mediaUrls(read)
    expect(
      await Promise.all(
        urls.map(async url => {
          const res = await fetch(url, { headers: { cookie } })
          await res.body?.cancel()
          return res.status
        }),
      ),
    ).toEqual(urls.map(() => 404))
  })

  test('deduplicates and discards across source_url and every stored media hash', async ({
    app,
    browser,
    client,
    ownedItems,
    screen,
  }) => {
    const sourceUrl = source()
    const files = [file('image/png'), file('image/gif'), file('video/mp4')]
    const { item } = await client.save(files, { sourceUrl })
    ownedItems.push({
      discardedLabel: client.title,
      path: `/items/${item.id}`,
    })
    const repeats = [
      { media: [file('image/png')], sourceUrl },
      ...files.map(media => ({ media: [media], sourceUrl: source() })),
    ]
    for (const input of repeats) {
      // biome-ignore lint/performance/noAwaitInLoops: sequential duplicate checks
      const duplicate = await client.save(input.media, {
        sourceUrl: input.sourceUrl,
      })
      expect(duplicate.duplicate).toBe(true)
      expect(duplicate.item.id).toBe(item.id)
    }

    await app.open('/inbox')
    await waitForHydration(browser, `[aria-label="Select ${client.title}"]`)
    await screen
      .getByRole('listitem')
      .filter({ has: screen.getByRole('link', client.title) })
      .getByRole('button', 'Discard')
      .tap()
    const confirmation = screen.getByRole('alertdialog')
    await confirmation.getByRole('button', 'Discard').tap()
    await confirmation.waitFor({ state: 'hidden' })
    await screen.getByRole('link', client.title).waitFor({ state: 'hidden' })

    await app.open('/inbox/discarded')
    const forget = screen.getByRole('button', `Forget ${client.title}`)
    await expect(forget).toBeVisible()
    try {
      for (const input of repeats) {
        // biome-ignore lint/performance/noAwaitInLoops: check each discarded hash/url
        const blocked = await client.call('save_item', {
          ...input,
          description: client.title,
          type: 'image',
        })
        expect(blocked.status).toBe(200)
        expect(blocked.body.result?.isError).toBe(true)
        expect(blocked.body.result?.content[0]?.text).toMatch(DISCARDED)
      }
    } finally {
      await waitForHydration(browser, `[aria-label="Forget ${client.title}"]`)
      await forget.tap()
      if (await confirmation.isVisible()) {
        await confirmation.getByRole('button', 'Forget').tap()
      }
      await expect(forget).toBeHidden()
    }
  })

  test('serves MP4 byte ranges (206/416), blocks visitors (404), and seeks in Chromium <video>', async ({
    app,
    browser,
    client,
  }) => {
    const clip = file('video/mp4', 15 * MB)
    const { item } = await client.save([file('image/gif', 2 * MB), clip])
    const video = item.media.find(media => media.kind === 'video')
    if (!video) {
      throw new Error('The saved item has no video')
    }
    const cookie = (await browser.cookies())
      .map(({ name, value }) => `${name}=${value}`)
      .join('; ')
    const [privateResponse, rangeResponse, invalidRange] = await Promise.all([
      fetch(video.url),
      fetch(video.url, { headers: { cookie, range: 'bytes=4-7' } }),
      fetch(video.url, { headers: { cookie, range: `bytes=${15 * MB}-` } }),
    ])
    await app.open('/inbox')
    const seek = await browser.evaluate(async url => {
      const clipElement = document.createElement('video')
      const error = new Promise<never>((_, reject) =>
        clipElement.addEventListener(
          'error',
          () =>
            reject(
              new Error(clipElement.error?.message ?? 'MP4 playback failed'),
            ),
          { once: true },
        ),
      )
      const metadata = new Promise<void>(resolve =>
        clipElement.addEventListener('loadedmetadata', () => resolve(), {
          once: true,
        }),
      )
      clipElement.src = url
      await Promise.race([metadata, error])
      const seeked = new Promise<void>(resolve =>
        clipElement.addEventListener('seeked', () => resolve(), { once: true }),
      )
      clipElement.currentTime = 5
      await Promise.race([seeked, error])
      return { duration: clipElement.duration, time: clipElement.currentTime }
    }, video.url)

    expect(seek).toEqual({ duration: 6, time: 5 })
    expect(privateResponse.status).toBe(404)
    expect(rangeResponse.status).toBe(206)
    expect(rangeResponse.headers.get('content-type')).toBe('video/mp4')
    expect(rangeResponse.headers.get('content-range')).toBe(
      `bytes 4-7/${15 * MB}`,
    )
    expect(await rangeResponse.text()).toBe('ftyp')
    expect(invalidRange.status).toBe(416)
    expect(invalidRange.headers.get('content-range')).toBe(`bytes */${15 * MB}`)
  })
})
