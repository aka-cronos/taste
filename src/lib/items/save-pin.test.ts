// @vitest-environment node
// Pins the caller-visible behaviour of both item save entry points — the web
// addManualItem server function and the MCP save_item tool — against a real
// in-memory D1 database, fake R2 bucket, and stubbed network boundary only.
import { resolve4, resolve6 } from 'node:dns/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { addManualItem } from '@/lib/items/add'
import { ownerItems, publicItems } from '@/lib/items/store'
import { createTools } from '@/lib/mcp/tools'
import { createTestD1 } from '@/test/d1'
import { fakeBucket, fakeImages } from '@/test/items'
import { mcpResult, toolResultSchema } from '@/test/mcp'
import { ownerFromHeaders, storage } from '@/test/server-env'
import { callUnchecked } from '@/test/server-functions'

vi.mock('cloudflare:workers', async () =>
  (await import('@/test/server-env')).createWorkersFake(),
)
vi.mock('@/lib/auth/request', async () =>
  (await import('@/test/server-env')).createAuthRequestFake(),
)
vi.mock('@tanstack/react-start/server', async () =>
  (await import('@/test/server-env')).createStartServerFake(),
)
vi.mock('@tanstack/react-start', async () =>
  (await import('@/test/server-functions')).createServerFunctionFake(),
)
vi.mock('node:dns/promises', () => ({ resolve4: vi.fn(), resolve6: vi.fn() }))

const ORIGIN = 'https://taste.example.com'
const PROTOCOL = '2026-07-28'
const OWNER = { email: 'owner@example.com' }
const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1])
const JPEG_BYTES = new Uint8Array([255, 216, 255, 1])
const PNG_BASE64 = Buffer.from(PNG_BYTES).toString('base64')
const YOUTUBE_URL = 'https://www.youtube.com/watch?v=kPr2ZfWJlbE'
const YOUTUBE_THUMB = 'https://i.ytimg.com/vi/kPr2ZfWJlbE/hqdefault.jpg'

const networkFetch = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  storage.db = createTestD1().db
  storage.bucket = fakeBucket()
  ownerFromHeaders.mockResolvedValue(OWNER)
  vi.mocked(resolve4).mockResolvedValue(['93.184.216.34'])
  vi.mocked(resolve6).mockResolvedValue([])
  networkFetch.mockReset()
  vi.stubGlobal('fetch', networkFetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function formFor(fields: Record<string, string | File>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value)
  }
  return data
}

const pngFile = (seed = 1) =>
  new File([new Uint8Array([...PNG_BYTES.slice(0, -1), seed])], 'poster.png', {
    type: 'image/png',
  })

const savedSchema = z.object({
  duplicate: z.boolean(),
  item: z.object({
    credit: z
      .object({ label: z.string(), url: z.string().nullable() })
      .nullable(),
    description: z.string(),
    id: z.string(),
    image: z.object({ url: z.string() }).nullable(),
    note: z.string().nullable(),
    origin: z.string(),
    sourceUrl: z.string().nullable(),
    status: z.string(),
    tags: z.array(z.string()),
    title: z.string().nullable(),
    type: z.string(),
  }),
})

const toolsSchema = z.object({
  tools: z.array(
    z.object({
      description: z.string(),
      inputSchema: z.object({
        properties: z.record(
          z.string(),
          z.object({ description: z.string().optional() }),
        ),
      }),
      name: z.string(),
    }),
  ),
})

async function mcpRpc<T extends z.ZodType>(
  schema: T,
  method: string,
  params: object = {},
) {
  const response = await createTools(
    { bucket: storage.bucket, db: storage.db, images: fakeImages() },
    ORIGIN,
    { writes: true },
  ).fetch(
    new Request(`${ORIGIN}/mcp`, {
      body: JSON.stringify({
        id: 1,
        jsonrpc: '2.0',
        method,
        params: {
          ...params,
          _meta: {
            'io.modelcontextprotocol/clientCapabilities': {},
            'io.modelcontextprotocol/protocolVersion': PROTOCOL,
          },
        },
      }),
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        'MCP-Protocol-Version': PROTOCOL,
        'Mcp-Method': method,
        ...('name' in params ? { 'Mcp-Name': String(params.name) } : {}),
      },
      method: 'POST',
    }),
  )
  return await mcpResult(response, schema)
}

async function callSaveItem(args: object) {
  return await mcpRpc(toolResultSchema, 'tools/call', {
    arguments: args,
    name: 'save_item',
  })
}

function parseSaved(result: z.output<typeof toolResultSchema>) {
  expect(result.isError, result.content[0]?.text).not.toBe(true)
  return savedSchema.parse(JSON.parse(result.content[0]?.text ?? ''))
}

describe('web addManualItem pinning', () => {
  it('publishes notes, uploaded images and links, and deduplicates by source', async () => {
    const note = await addManualItem({
      data: formFor({
        description: 'Warm palette',
        note: 'Strong typography',
        tags: ' Poster , POSTER, warm ',
        type: 'note',
      }),
    })
    expect('fieldErrors' in note).toBe(false)
    if ('fieldErrors' in note) {
      return
    }
    expect(note).toMatchObject({
      duplicate: false,
      item: {
        description: 'Warm palette',
        note: 'Strong typography',
        origin: 'manual',
        sourceUrl: null,
        status: 'published',
        tags: ['poster', 'warm'],
        type: 'note',
      },
    })
    expect(storage.bucket.objects.size).toBe(0)

    const img = await addManualItem({
      data: formFor({ image: pngFile(3), tags: 'print', type: 'image' }),
    })
    if ('fieldErrors' in img) {
      throw new Error('unexpected field errors')
    }
    expect(img).toMatchObject({
      duplicate: false,
      item: {
        image: { url: `/media/items/${img.item.id}` },
        origin: 'manual',
        status: 'published',
        tags: ['print'],
        type: 'image',
      },
    })
    const imgDup = await addManualItem({
      data: formFor({ image: pngFile(3), tags: 'editorial', type: 'image' }),
    })
    expect(imgDup).toMatchObject({
      duplicate: true,
      item: { id: img.item.id, tags: ['editorial', 'print'] },
    })
    expect([...storage.bucket.objects.keys()]).toEqual([`items/${img.item.id}`])

    networkFetch
      .mockResolvedValueOnce(
        Response.json({ thumbnail_url: YOUTUBE_THUMB, title: 'Design film' }),
      )
      .mockResolvedValueOnce(
        new Response(JPEG_BYTES, { headers: { 'content-type': 'image/jpeg' } }),
      )
    const video = await addManualItem({
      data: formFor({ sourceUrl: YOUTUBE_URL, tags: 'film', type: 'link' }),
    })
    if ('fieldErrors' in video) {
      throw new Error('unexpected field errors')
    }
    expect(video).toMatchObject({
      duplicate: false,
      item: {
        image: { url: `/media/items/${video.item.id}` },
        origin: 'manual',
        sourceUrl: YOUTUBE_URL,
        status: 'published',
        tags: ['film'],
        title: 'Design film',
        type: 'link',
      },
    })
    const videoDup = await addManualItem({
      data: formFor({
        sourceUrl: `${YOUTUBE_URL}#t=10`,
        tags: 'motion',
        type: 'link',
      }),
    })
    expect(videoDup).toMatchObject({
      duplicate: true,
      item: { id: video.item.id, tags: ['film', 'motion'] },
    })
    expect(networkFetch).toHaveBeenCalledTimes(2)
  })

  it('publishes a link URL-only when its page cannot be fetched', async () => {
    networkFetch.mockResolvedValueOnce(
      new Response('Not found', { status: 404 }),
    )
    const saved = await addManualItem({
      data: formFor({
        description: 'Manual note',
        sourceUrl: 'https://example.com/missing',
        tags: 'ref',
        type: 'link',
      }),
    })
    expect(saved).toMatchObject({
      duplicate: false,
      item: {
        description: 'Manual note',
        image: null,
        origin: 'manual',
        sourceUrl: 'https://example.com/missing',
        status: 'published',
        tags: ['ref'],
        title: null,
        type: 'link',
      },
    })
  })

  it('resaves a discarded source manually and preserves inbox status on duplicates', async () => {
    const store = ownerItems({ bucket: storage.bucket, db: storage.db })
    const agentImg = parseSaved(
      await callSaveItem({
        description: 'Agent poster',
        imageBase64: PNG_BASE64,
        imageContentType: 'image/png',
        tags: ['agent-tag'],
        type: 'image',
      }),
    )
    const dup = await addManualItem({
      data: formFor({
        description: 'Owner overwrite attempt',
        image: pngFile(1),
        tags: 'owner-tag',
        type: 'image',
      }),
    })
    expect(dup).toMatchObject({
      duplicate: true,
      item: {
        description: 'Agent poster',
        id: agentImg.item.id,
        status: 'inbox',
        tags: ['agent-tag', 'owner-tag'],
      },
    })
    expect(await publicItems(storage.db).get(agentImg.item.id)).toBeNull()

    await store.discard([agentImg.item.id])
    expect((await store.discards()).count).toBe(1)

    const resaved = await addManualItem({
      data: formFor({ image: pngFile(1), type: 'image' }),
    })
    expect(resaved).toMatchObject({
      duplicate: false,
      item: { origin: 'manual', status: 'published', type: 'image' },
    })
    expect((await store.discards()).count).toBe(0)
  })

  it('returns fieldErrors for invalid form input without touching storage', async () => {
    expect(
      await addManualItem({ data: formFor({ note: '   ', type: 'note' }) }),
    ).toEqual({ fieldErrors: { note: 'Write a note first.' } })

    expect(
      await addManualItem({ data: formFor({ sourceUrl: '', type: 'link' }) }),
    ).toEqual({ fieldErrors: { sourceUrl: 'Paste a URL first.' } })

    expect(
      await addManualItem({
        data: formFor({ sourceUrl: 'javascript:alert(1)', type: 'link' }),
      }),
    ).toEqual({ fieldErrors: { sourceUrl: 'Invalid URL.' } })

    expect(await addManualItem({ data: formFor({ type: 'image' }) })).toEqual({
      fieldErrors: { image: 'Choose an image first.' },
    })

    expect(
      await addManualItem({
        data: formFor({
          image: new File(['hello'], 'notes.txt', { type: 'text/plain' }),
          type: 'image',
        }),
      }),
    ).toEqual({
      fieldErrors: {
        image: 'Choose a PNG, JPEG, GIF or WebP image up to 10 MB.',
      },
    })

    expect(
      await addManualItem({
        data: formFor({
          note: 'ok',
          tags: Array.from({ length: 51 }, (_, i) => `t${i}`).join(','),
          type: 'note',
        }),
      }),
    ).toEqual({
      fieldErrors: {
        tags: 'Use up to 50 tags, each at most 100 characters.',
      },
    })

    expect(storage.bucket.objects.size).toBe(0)
    expect(
      await ownerItems({ bucket: storage.bucket, db: storage.db }).count(),
    ).toBe(0)
  })

  it('rejects unsafe URLs and non-FormData payloads before touching storage', async () => {
    await expect(
      addManualItem({
        data: formFor({ sourceUrl: 'http://127.0.0.1/secret', type: 'link' }),
      }),
    ).rejects.toThrow()
    await expect(
      callUnchecked(addManualItem, 'not-form-data'),
    ).rejects.toThrow()
    expect(storage.bucket.objects.size).toBe(0)
    expect(
      await ownerItems({ bucket: storage.bucket, db: storage.db }).count(),
    ).toBe(0)
  })
})

describe('MCP save_item pinning', () => {
  it('preserves the save_item tool description and parameter descriptions', async () => {
    const listed = await mcpRpc(toolsSchema, 'tools/list')
    const saveItem = listed.tools.find(tool => tool.name === 'save_item')
    expect(saveItem?.description).toBe(
      'Save a reference to the owner’s inbox for review. Requires a rich visual description (subject, style, palette, medium, composition); reuse tags from list_tags and always pass credit. Posts with visuals: type "image" with sourceUrl for the post and its files in media. When a post has several photos, GIFs or short videos, send them all in media, in post order; the first is the cover. media takes up to 10 files, each a url (or raw base64 plus contentType): PNG, JPEG, GIF or WebP up to 10 MB, MP4 up to 15 MB. X serves GIFs as MP4. If a video is over 15 MB, save the post as type "link" with sourceUrl and no media: Taste keeps a cover and the link. imageUrl (or imageBase64 plus imageContentType) is shorthand for a single image. Pages: type "link" with sourceUrl; Taste fetches the cover unless you send media. Notes: type "note" with note. Duplicates (same sourceUrl or any same file) return duplicate: true and the existing item, merging tags only. Sources the owner discarded are rejected; skip them.',
    )
    expect(
      Object.fromEntries(
        Object.entries(saveItem?.inputSchema.properties ?? {}).map(
          ([key, schema]) => [key, schema.description],
        ),
      ),
    ).toEqual({
      creditAuthor: 'Creator’s name or handle, e.g. "@studio".',
      creditUrl: 'Creator’s profile or the original work.',
      description:
        'Rich visual description: subject, style, palette, medium, composition and why it is worth keeping.',
      imageBase64: 'Raw base64 image bytes, without a data: prefix.',
      imageContentType: undefined,
      imageUrl:
        'Largest available image URL. Taste stores a copy. Shorthand for media with one image; image items only, never together with media.',
      media:
        'Every photo, GIF and short video of the post, in post order; the first is the cover. Image and link items. PNG, JPEG, GIF or WebP up to 10 MB, MP4 up to 15 MB, at most 10 files; those sent as base64, up to 17 MB together. One invalid file rejects the whole save.',
      note: 'The owner’s own note, or the body of a note item.',
      sourceUrl:
        'Post or page the reference came from; duplicates are detected by it, so save a post once, with all its files in media. Links and images only; for note citations use creditUrl.',
      tags: '3-8 lowercase tags, reusing existing ones from list_tags.',
      title: 'Short title; links fetch one if omitted.',
      type: undefined,
    })
  })

  it('saves notes, base64 images, URL images and links to inbox with deduplication', async () => {
    const note = parseSaved(
      await callSaveItem({
        creditAuthor: 'Studio',
        creditUrl: 'https://example.com/studio',
        description: 'Architectural observation',
        note: 'Concrete shadow study',
        tags: ['Brutalism', 'SHADOW'],
        type: 'note',
      }),
    )
    expect(note).toMatchObject({
      duplicate: false,
      item: {
        credit: { label: 'Studio', url: 'https://example.com/studio' },
        description: 'Architectural observation',
        note: 'Concrete shadow study',
        origin: 'agent',
        sourceUrl: null,
        status: 'inbox',
        tags: ['brutalism', 'shadow'],
        type: 'note',
      },
    })

    const b64 = parseSaved(
      await callSaveItem({
        description: 'Base64 poster',
        imageBase64: PNG_BASE64,
        imageContentType: 'image/png',
        tags: ['poster'],
        type: 'image',
      }),
    )
    expect(b64).toMatchObject({
      duplicate: false,
      item: {
        image: { url: `${ORIGIN}/media/items/${b64.item.id}` },
        origin: 'agent',
        sourceUrl: null,
        status: 'inbox',
        type: 'image',
      },
    })

    // Same bytes from an imageUrl deduplicate against the base64 image.
    networkFetch.mockResolvedValueOnce(
      new Response(PNG_BYTES, { headers: { 'content-type': 'image/png' } }),
    )
    const imgUrlDup = parseSaved(
      await callSaveItem({
        description: 'Duplicate via URL',
        imageUrl: 'https://cdn.example.com/copy.png',
        tags: ['extra'],
        type: 'image',
      }),
    )
    expect(imgUrlDup).toMatchObject({
      duplicate: true,
      item: { id: b64.item.id, tags: ['extra', 'poster'] },
    })

    // A new imageUrl without sourceUrl uses imageUrl as its sourceUrl.
    networkFetch.mockResolvedValueOnce(
      new Response(JPEG_BYTES, { headers: { 'content-type': 'image/jpeg' } }),
    )
    const imgUrlNew = parseSaved(
      await callSaveItem({
        description: 'Remote JPEG',
        imageUrl: 'https://cdn.example.com/photo.jpg',
        type: 'image',
      }),
    )
    expect(imgUrlNew).toMatchObject({
      duplicate: false,
      item: {
        origin: 'agent',
        sourceUrl: 'https://cdn.example.com/photo.jpg',
        status: 'inbox',
        type: 'image',
      },
    })

    // A link fetches metadata when available and preserves the agent's description.
    networkFetch
      .mockResolvedValueOnce(
        Response.json({ thumbnail_url: YOUTUBE_THUMB, title: 'YT title' }),
      )
      .mockResolvedValueOnce(
        new Response(JPEG_BYTES, { headers: { 'content-type': 'image/jpeg' } }),
      )
    const link = parseSaved(
      await callSaveItem({
        description: 'Agent summary',
        sourceUrl: YOUTUBE_URL,
        tags: ['video'],
        type: 'link',
      }),
    )
    expect(link).toMatchObject({
      duplicate: false,
      item: {
        description: 'Agent summary',
        image: { url: `${ORIGIN}/media/items/${link.item.id}` },
        origin: 'agent',
        sourceUrl: YOUTUBE_URL,
        status: 'inbox',
        title: 'YT title',
        type: 'link',
      },
    })
  })

  it('rejects discarded sources until forgotten and preserves published duplicates', async () => {
    const store = ownerItems({ bucket: storage.bucket, db: storage.db })
    const saved = parseSaved(
      await callSaveItem({
        description: 'Poster',
        imageBase64: PNG_BASE64,
        imageContentType: 'image/png',
        sourceUrl: 'https://example.com/post',
        type: 'image',
      }),
    )
    await store.discard([saved.item.id])

    const byUrl = await callSaveItem({
      description: 'Again',
      sourceUrl: 'https://example.com/post#hash',
      type: 'link',
    })
    expect(byUrl.isError).toBe(true)
    expect(byUrl.content[0]?.text).toContain('discarded')

    const byBytes = await callSaveItem({
      description: 'Again by bytes',
      imageBase64: PNG_BASE64,
      imageContentType: 'image/png',
      type: 'image',
    })
    expect(byBytes.isError).toBe(true)
    expect(byBytes.content[0]?.text).toContain('discarded')
    expect(await store.count('inbox')).toBe(0)
    expect(storage.bucket.objects.size).toBe(0)

    const [entry] = (await store.discards()).entries
    await store.forget(entry?.id ?? 0)
    const allowed = parseSaved(
      await callSaveItem({
        description: 'Allowed again',
        imageBase64: PNG_BASE64,
        imageContentType: 'image/png',
        type: 'image',
      }),
    )
    expect(allowed.duplicate).toBe(false)
    await store.setStatus([allowed.item.id], 'published')

    const dupPublished = parseSaved(
      await callSaveItem({
        description: 'Should not overwrite',
        imageBase64: PNG_BASE64,
        imageContentType: 'image/png',
        tags: ['merged'],
        type: 'image',
      }),
    )
    expect(dupPublished).toMatchObject({
      duplicate: true,
      item: {
        description: 'Allowed again',
        id: allowed.item.id,
        status: 'published',
        tags: ['merged'],
      },
    })
  })

  it('rejects invalid inputs, status/origin overrides, unsafe URLs and unreachable images', async () => {
    const invalidCases: object[] = [
      { note: 'no description', type: 'note' },
      { description: '   ', note: 'blank description', type: 'note' },
      {
        description: 'override status',
        note: 'x',
        status: 'published',
        type: 'note',
      },
      {
        description: 'override origin',
        note: 'x',
        origin: 'manual',
        type: 'note',
      },
      {
        description: 'note with source',
        note: 'x',
        sourceUrl: 'https://example.com/a',
        type: 'note',
      },
      { description: 'empty note', note: '   ', type: 'note' },
      { description: 'link without source', type: 'link' },
      { description: 'image without source', type: 'image' },
      {
        description: 'both image sources',
        imageBase64: PNG_BASE64,
        imageContentType: 'image/png',
        imageUrl: 'https://example.com/a.png',
        type: 'image',
      },
      {
        description: 'base64 without content type',
        imageBase64: PNG_BASE64,
        type: 'image',
      },
      {
        description: 'image field on note',
        imageUrl: 'https://example.com/a.png',
        note: 'x',
        type: 'note',
      },
      {
        description: 'bad base64',
        imageBase64: '!!!!',
        imageContentType: 'image/png',
        type: 'image',
      },
      {
        description: 'spoofed image bytes',
        imageBase64: Buffer.from('not an image').toString('base64'),
        imageContentType: 'image/png',
        type: 'image',
      },
      {
        creditUrl: 'javascript:alert(1)',
        description: 'bad credit',
        note: 'x',
        type: 'note',
      },
      {
        description: 'unsafe image URL',
        imageUrl: 'http://127.0.0.1/x.png',
        type: 'image',
      },
      {
        description: 'unsafe link URL',
        sourceUrl: 'http://127.0.0.1/post',
        type: 'link',
      },
    ]
    for (const args of invalidCases) {
      // biome-ignore lint/performance/noAwaitInLoops: independently check each invalid call
      expect((await callSaveItem(args)).isError, JSON.stringify(args)).toBe(
        true,
      )
    }

    networkFetch.mockResolvedValueOnce(new Response('Missing', { status: 404 }))
    const missingImg = await callSaveItem({
      description: 'Unreachable image',
      imageUrl: 'https://cdn.example.com/404.png',
      type: 'image',
    })
    expect(missingImg.isError).toBe(true)

    expect(storage.bucket.objects.size).toBe(0)
    expect(
      await ownerItems({ bucket: storage.bucket, db: storage.db }).count(),
    ).toBe(0)
  })
})
