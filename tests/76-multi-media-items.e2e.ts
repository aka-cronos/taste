import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'
import { callTool, mcpAccessToken } from './support/mcp'
import { ownedInboxWriterTest, waitForItemInteractivity } from './support/owned'

const IMAGE_LIMIT = /Media 2:.*10 MB/u
const VIDEO_LIMIT = /Media 2:.*15 MB/u
const CONTENT_TYPE = /contentType/u
const SECOND_FILE = /Media 2:/u
const FILE_COUNT = /at most 10/u
const DISCARDED = /discarded/iu
const X_GIF = /X serves\s+GIFs as MP4/u
const VIDEO_FALLBACK = /over 15 MB[\s\S]+?link/u

const MB = 1024 * 1024
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1kAAAAASUVORK5CYII=',
  'base64',
)
const gif = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64',
)
const mp4 = Buffer.from(
  'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAM7bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAF3AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAmV0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAF3AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAABdwAAAAAAABAAAAAAHdbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAABgABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABiG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAUhzdGJsAAAAuHN0c2QAAAAAAAAAAQAAAKhhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFUxhdmM2My4yNC4xMDAgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALmF2Y0MBQsAK/+EAFmdCwArZHsBEAAADAAQAAAMACDxImSABAAVoy4PLIAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAAABiAAAAAAAAABhzdHRzAAAAAAAAAAEAAAAGAABAAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAGAAAAAQAAACxzdHN6AAAAAAAAAAAAAAAGAAAAGwAAAAoAAAAKAAAACQAAAAkAAAAJAAAAFHN0Y28AAAAAAAAAAQAAA2sAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYzLjE2LjEwMAAAAAhmcmVlAAAAUm1kYXQAAAAXZYiEBf///wRRQABQ58cAAbBo4AAjQ4AAAAAGQZo4C/qAAAAABkGaVAL+oAAAAAVBmmAX9QAAAAVBmoAW9QAAAAVBmqAV9Q==',
  'base64',
)

function gifWithComment(size: number, marker: string) {
  const bytes = Buffer.alloc(size)
  gif.copy(bytes, 0, 0, gif.length - 1)
  let offset = gif.length - 1
  bytes.set([0x21, 0xfe], offset)
  offset += 2
  const markerBytes = Buffer.from(marker)
  bytes[offset] = markerBytes.length
  offset += 1
  markerBytes.copy(bytes, offset)
  offset += markerBytes.length
  while (offset < bytes.length - 2) {
    const length = Math.min(255, bytes.length - offset - 3)
    if (length === 0) {
      break
    }
    bytes[offset] = length
    offset += length + 1
  }
  bytes[offset + 1] = 0x3b
  return bytes
}

function file(
  contentType: 'image/png' | 'image/gif' | 'video/mp4',
  size = 2048,
) {
  const marker = randomUUID()
  if (contentType === 'image/gif') {
    return {
      base64: gifWithComment(size, marker).toString('base64'),
      contentType,
    }
  }
  const bytes = Buffer.alloc(size)
  const prefix = contentType === 'image/png' ? png : mp4
  prefix.copy(bytes)
  if (contentType === 'video/mp4') {
    bytes.writeUInt32BE(size - mp4.length, mp4.length)
    bytes.write('free', mp4.length + 4)
    bytes.write(marker, mp4.length + 8)
  } else {
    bytes.write(marker, png.length)
  }
  return { base64: bytes.toString('base64'), contentType }
}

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

function toolValue(response: ToolResponse): unknown {
  expect(response.status).toBe(200)
  expect(response.body.result?.isError).toBeFalsy()
  return JSON.parse(response.body.result?.content[0]?.text ?? 'null')
}

interface Client {
  call: (name: string, args?: Record<string, unknown>) => Promise<ToolResponse>
  save: (
    media: unknown[],
    fields?: Record<string, unknown>,
  ) => Promise<z.infer<typeof savedSchema>>
  title: string
  token: string
}
let accessToken: Promise<string> | undefined

const test = ownedInboxWriterTest.extend<{ client: Client }>({
  client: async ({ app, browser, screen, ownedPaths }, use) => {
    accessToken ??= mcpAccessToken({ app, browser, screen }).catch(error => {
      accessToken = undefined
      throw error
    })
    const token = await accessToken
    const title = `Media verification ${randomUUID()}`
    const call: Client['call'] = (name, args) =>
      callTool(app, token, name, args)
    await use({
      call,
      title,
      token,
      save: async (media, fields) => {
        const saved = expect(
          toolValue(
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
    })
  },
})

const source = () => `https://x.com/example/status/${randomUUID()}`

function mediaUrls(item: z.infer<typeof itemSchema>) {
  return item.media
    .flatMap(media => [media.url, media.previewUrl, media.displayUrl])
    .filter(url => url !== undefined)
}

describe('Multi-media items', { session: 'owner' }, () => {
  test('An agent can save an X post with several photos, a GIF (MP4) or a short video through save_item media, and every file is stored in order', async ({
    app,
    browser,
    client,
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
      toolValue(await client.call('get_item', { id: item.id })),
    ).toMatchSchema(itemSchema)
    const cookies = (await browser.cookies())
      .map(({ name, value }) => `${name}=${value}`)
      .join('; ')
    const stored = await Promise.all(
      read.media.map(async media => {
        const response = await fetch(media.url, {
          headers: { cookie: cookies },
        })
        expect(response.status).toBe(200)
        return {
          base64: Buffer.from(await response.arrayBuffer()).toString('base64'),
          contentType: response.headers.get('content-type'),
        }
      }),
    )
    await app.open('/inbox')

    expect(duplicate).toBe(false)
    expect(read.sourceUrl).toBe(sourceUrl)
    expect(read.image?.url).toBe(read.media[0]?.url)
    expect(stored).toEqual(files)
    await expect(screen.getByRole('link', client.title)).toBeVisible()
    await app.screenshot('ordered-media')
  })

  test('Over-limit, unsupported or invalid files are rejected with a clear error and nothing is saved', async ({
    client,
  }) => {
    const good = file('image/png')
    const invalid = [
      {
        media: [good, file('image/gif', 10 * MB + 1)],
        message: IMAGE_LIMIT,
      },
      {
        media: [good, file('video/mp4', 15 * MB + 1)],
        message: VIDEO_LIMIT,
      },
      {
        media: [good, { ...good, contentType: 'image/svg+xml' }],
        message: CONTENT_TYPE,
      },
      {
        media: [good, { ...good, contentType: 'video/mp4' }],
        message: SECOND_FILE,
      },
      { media: Array.from({ length: 11 }, () => good), message: FILE_COUNT },
    ]
    for (const { media, message } of invalid) {
      // biome-ignore lint/performance/noAwaitInLoops: Send large payloads one at a time.
      const reply = await client.call('save_item', {
        description: client.title,
        media,
        title: client.title,
        type: 'image',
      })
      expect(reply.status).toBe(200)
      expect(reply.body.result?.isError).toBe(true)
      expect(reply.body.result?.content[0]?.text).toMatch(message)
    }
    const search = expect(
      toolValue(await client.call('search_items', { q: client.title })),
    ).toMatchSchema(z.object({ items: z.array(itemSchema) }))
    expect(search.items).toHaveLength(0)
    expect((await client.save([good])).duplicate).toBe(false)
  })

  test('Deduplication and discard cover both source_url and all stored media hashes of an item', async ({
    app,
    browser,
    client,
    ownedPaths,
    screen,
  }) => {
    const sourceUrl = source()
    const files = [file('image/png'), file('image/gif'), file('video/mp4')]
    const { item } = await client.save(files, { sourceUrl })
    const repeats = [
      { media: [file('image/png')], sourceUrl },
      ...files.map(media => ({ media: [media], sourceUrl: source() })),
    ]
    for (const input of repeats) {
      // biome-ignore lint/performance/noAwaitInLoops: Keep writes sequential against the local database.
      const duplicate = await client.save(input.media, {
        sourceUrl: input.sourceUrl,
      })
      expect(duplicate.duplicate).toBe(true)
      expect(duplicate.item.id).toBe(item.id)
    }
    await browser.goto(`${app.baseUrl}/inbox`, { waitUntil: 'networkidle' })
    await screen
      .getByRole('listitem')
      .filter({ has: screen.getByRole('link', client.title) })
      .getByRole('button', 'Discard')
      .tap()
    await screen.getByRole('alertdialog').getByRole('button', 'Discard').tap()
    await screen.getByRole('link', client.title).waitFor({ state: 'hidden' })
    ownedPaths.pop()
    await app.open('/inbox/discarded')
    const forget = screen.getByRole('button', `Forget ${client.title}`)
    await expect(forget).toBeVisible()
    await app.screenshot('discarded-media')
    try {
      for (const input of repeats) {
        // biome-ignore lint/performance/noAwaitInLoops: Replay each discarded input separately.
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
      await forget.tap()
      const confirmation = screen.getByRole('alertdialog')
      if (await confirmation.isVisible()) {
        await confirmation.getByRole('button', 'Forget').tap()
      }
      await expect(forget).toBeHidden()
    }
  })

  test('Existing items keep working unchanged after the migration', () => {
    const database = new DatabaseSync(':memory:')
    try {
      const migrations = [
        '0001_items.sql',
        '0002_original_image_hashes.sql',
        '0003_discards.sql',
        '0004_collections.sql',
        '0005_image_variants.sql',
      ]
      const apply = (name: string) =>
        database.exec(
          readFileSync(
            new URL(`../migrations/${name}`, import.meta.url),
            'utf8',
          ),
        )
      for (const migration of migrations) {
        apply(migration)
      }
      database.exec(`INSERT INTO items (id, type, origin, status, image_key, image_width,
        image_height, content_hash, preview_key, display_key, original_bytes, variants_at, created_at, updated_at, published_at)
        VALUES ('legacy', 'image', 'agent', 'published', 'old.png', 640, 480, 'old-hash',
        'preview.webp', 'display.webp', 128, 1, 1, 1, 1)`)
      apply('0006_item_media.sql')

      expect(
        database
          .prepare(
            'SELECT item_id, position, file_key, width, height, content_hash, preview_key, display_key, original_bytes, variants_at FROM item_media',
          )
          .all(),
      ).toEqual([
        {
          item_id: 'legacy',
          position: 0,
          file_key: 'old.png',
          width: 640,
          height: 480,
          content_hash: 'old-hash',
          preview_key: 'preview.webp',
          display_key: 'display.webp',
          original_bytes: 128,
          variants_at: 1,
        },
      ])
    } finally {
      database.close()
    }
  })

  test('Deleting an item removes all its media from R2', async ({
    app,
    browser,
    client,
    ownedPaths,
    screen,
  }) => {
    const { item } = await client.save([
      file('image/png'),
      file('image/gif'),
      file('video/mp4'),
    ])
    const urls = mediaUrls(item)
    const cookie = (await browser.cookies())
      .map(({ name, value }) => `${name}=${value}`)
      .join('; ')
    const statuses = () =>
      Promise.all(
        urls.map(async url => {
          const response = await fetch(url, { headers: { cookie } })
          await response.body?.cancel()
          return response.status
        }),
      )
    expect(await statuses()).toEqual(urls.map(() => 200))
    await app.open(`/items/${item.id}`)
    await waitForItemInteractivity(browser)
    await screen.getByRole('button', 'Delete item').tap()
    await screen.getByRole('button', 'Delete permanently').tap()
    await screen.getByRole('button', 'Add item').waitFor()
    ownedPaths.pop()

    expect(await statuses()).toEqual(urls.map(() => 404))
    await app.open('/inbox')
    await expect(screen.getByRole('link', client.title)).toBeHidden()
    await app.screenshot('deleted-media')
  })

  test('Tool description, MCP instructions and the skill describe media, types, limits and the >15 MB video fallback to link', async ({
    app,
    client,
  }) => {
    const request = async (method: string, params = {}) => {
      const response = await fetch(`${app.baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${client.token}`,
          'content-type': 'application/json',
          'mcp-protocol-version': '2025-11-25',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
      expect(response.status).toBe(200)
      const raw = await response.text()
      return JSON.parse(
        response.headers.get('content-type')?.includes('event-stream')
          ? (raw
              .split('\n')
              .find(line => line.startsWith('data:'))
              ?.slice(5) ?? '')
          : raw,
      )
    }
    const initialized = expect(
      await request('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'Taste e2e', version: '1' },
      }),
    ).toMatchSchema(
      z.object({ result: z.object({ instructions: z.string() }) }),
    )
    const tools = expect(await request('tools/list')).toMatchSchema(
      z.object({
        result: z.object({
          tools: z.array(
            z.object({
              name: z.string(),
              description: z.string(),
              inputSchema: z.unknown(),
            }),
          ),
        }),
      }),
    )
    const save = tools.result.tools.find(tool => tool.name === 'save_item')
    const skill = readFileSync(
      new URL('../skills/taste/SKILL.md', import.meta.url),
      'utf8',
    )
    for (const text of [
      initialized.result.instructions,
      save?.description ?? '',
      skill,
    ]) {
      for (const term of [
        'media',
        'PNG',
        'JPEG',
        'GIF',
        'WebP',
        'MP4',
        '10 MB',
        '15 MB',
        'post order',
        'link',
      ]) {
        expect(text).toContain(term)
      }
      expect(text).toMatch(X_GIF)
      expect(text).toMatch(VIDEO_FALLBACK)
    }
    expect(JSON.stringify(save?.inputSchema)).toContain('17 MB')
  })

  test('The media route returns each stored file and serves MP4 byte ranges', async ({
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
    const privateResponse = await fetch(video.url)
    const response = await fetch(video.url, {
      headers: { cookie, range: 'bytes=4-7' },
    })
    const invalidRange = await fetch(video.url, {
      headers: { cookie, range: `bytes=${15 * MB}-` },
    })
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
    expect(response.status).toBe(206)
    expect(response.headers.get('content-type')).toBe('video/mp4')
    expect(response.headers.get('content-range')).toBe(`bytes 4-7/${15 * MB}`)
    expect(await response.text()).toBe('ftyp')
    expect(invalidRange.status).toBe(416)
    expect(invalidRange.headers.get('content-range')).toBe(`bytes */${15 * MB}`)
  })
})
