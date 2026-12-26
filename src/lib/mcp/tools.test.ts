// Pins what MCP clients get from the item tools, through the MCP handler and
// a real (in-memory) D1 database.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { PublicFetcher } from '@/lib/items/fetch-url'
import { ownerItems } from '@/lib/items/store'
import { createTools } from '@/lib/mcp/tools'
import { ownerMemories } from '@/lib/memories/store'
import { createTestD1 } from '@/test/d1'
import {
  fakeBucket,
  fakeImages,
  imageOf,
  mp4Clip,
  pngImage,
  shrinkingImages,
} from '@/test/items'
import { resultIn, toolResultSchema } from '@/test/mcp'

const DEFAULT_HTML = {
  bytes: new TextEncoder().encode(
    '<html><head><title>Fetched title</title><meta name="description" content="Fetched"></head></html>',
  ),
  contentType: 'text/html',
}
const fetchUrl: PublicFetcher = vi.fn()

const ORIGIN = 'https://taste.example.com'
const PROTOCOL = '2026-07-28'
const LEGACY_PROTOCOL = '2025-11-25'
const MB = 1024 * 1024

let db: D1Database
let bucket: ReturnType<typeof fakeBucket>
let images: ReturnType<typeof fakeImages>

beforeEach(() => {
  ;({ db } = createTestD1())
  bucket = fakeBucket()
  images = fakeImages()
  vi.clearAllMocks()
  vi.mocked(fetchUrl).mockReset().mockResolvedValue(DEFAULT_HTML)
})

interface CallOptions {
  /** Speak the previous protocol. */
  legacy?: boolean
  /** Whether the access token grants writes. */
  writes?: boolean
}

/** Calls a tool over HTTP, in the current protocol or the previous one. */
function callTool(
  name: string,
  args: object = {},
  { legacy = false, writes = true }: CallOptions = {},
) {
  return createTools({ bucket, db, images }, ORIGIN, {
    fetchUrl,
    writes,
  }).fetch(
    new Request(`${ORIGIN}/mcp`, {
      body: JSON.stringify({
        id: 1,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: {
          ...(legacy
            ? {}
            : {
                _meta: {
                  'io.modelcontextprotocol/clientCapabilities': {},
                  'io.modelcontextprotocol/protocolVersion': PROTOCOL,
                },
              }),
          arguments: args,
          name,
        },
      }),
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        ...(legacy
          ? { 'MCP-Protocol-Version': LEGACY_PROTOCOL }
          : {
              'MCP-Protocol-Version': PROTOCOL,
              'Mcp-Method': 'tools/call',
              'Mcp-Name': name,
            }),
      },
      method: 'POST',
    }),
  )
}

/** What a tool answers with, checked against `schema`. */
async function toolAs<T extends z.ZodType>(
  schema: T,
  name: string,
  args?: object,
  options?: CallOptions,
) {
  return schema.parse(await tool(name, args, options))
}

async function tool(
  name: string,
  args: object = {},
  options: CallOptions = {},
): Promise<unknown> {
  const response = await callTool(name, args, options)
  const body = await response.text()
  // The previous protocol answers with a one-message event stream.
  const result = resultIn(
    JSON.parse(body.slice(body.indexOf('{'))),
    toolResultSchema,
  )
  const text = result.content[0]?.text ?? ''
  if (result.isError) {
    throw new Error(text)
  }
  return JSON.parse(text)
}

const pageSchema = z.object({
  items: z.array(z.looseObject({ id: z.string() })),
  nextCursor: z.string().nullable(),
})
const savedSchema = z.object({
  duplicate: z.boolean(),
  item: z.looseObject({ id: z.string(), tags: z.array(z.string()) }),
})
const memorySchema = z.looseObject({ id: z.string() })

const PNG_BASE64 = btoa(String.fromCharCode(137, 80, 78, 71, 13, 10, 26, 10, 1))

describe('MCP item tools', () => {
  it('save_item saves to the inbox and returns the item with absolute image URLs', async () => {
    const saved = await toolAs(savedSchema, 'save_item', {
      creditAuthor: 'Artist',
      description: 'Warm poster',
      imageBase64: PNG_BASE64,
      imageContentType: 'image/png',
      sourceUrl: 'https://example.com/post',
      tags: ['Poster', 'warm'],
      type: 'image',
    })
    expect(saved).toMatchObject({
      duplicate: false,
      item: {
        credit: { label: 'Artist', url: 'https://example.com/post' },
        description: 'Warm poster',
        image: { url: `${ORIGIN}/media/items/${saved.item.id}` },
        origin: 'agent',
        sourceUrl: 'https://example.com/post',
        status: 'inbox',
        tags: ['poster', 'warm'],
        type: 'image',
      },
    })
    expect([...bucket.objects.keys()]).toEqual([`items/${saved.item.id}`])
    const again = await toolAs(savedSchema, 'save_item', {
      description: 'Same post',
      imageBase64: PNG_BASE64,
      imageContentType: 'image/png',
      sourceUrl: 'https://example.com/post',
      tags: ['grain'],
      type: 'image',
    })
    expect(again).toMatchObject({
      duplicate: true,
      item: { id: saved.item.id, tags: ['grain', 'poster', 'warm'] },
    })
    expect([...bucket.objects.keys()]).toEqual([`items/${saved.item.id}`])
  })

  it('get_item returns inbox items with status and origin, or null', async () => {
    const { item } = await toolAs(savedSchema, 'save_item', {
      description: 'A post',
      sourceUrl: 'https://example.com/a',
      type: 'link',
    })
    expect(await tool('get_item', { id: item.id })).toMatchObject({
      description: 'A post',
      id: item.id,
      origin: 'agent',
      status: 'inbox',
      title: 'Fetched title',
    })
    expect(await tool('get_item', { id: 'missing' })).toBeNull()
  })

  it('search_items pages through both statuses and filters', async () => {
    const now = vi.spyOn(Date, 'now')
    const saved: string[] = []
    for (const [i, tags] of [
      ['warm'],
      ['warm', 'poster'],
      ['cold'],
    ].entries()) {
      now.mockReturnValue(1000 + i)
      // biome-ignore lint/performance/noAwaitInLoops: items need distinct times
      const { item } = await toolAs(savedSchema, 'save_item', {
        description: `Brutalist ${i}`,
        note: `Note ${i}`,
        tags,
        type: 'note',
      })
      saved.push(item.id)
    }
    now.mockRestore()
    const first = await toolAs(pageSchema, 'search_items', { limit: 2 })
    expect(first.items.map(item => item.id)).toEqual([saved[2], saved[1]])
    expect(first.items.map(item => item.status)).toEqual(['inbox', 'inbox'])
    const second = await toolAs(pageSchema, 'search_items', {
      cursor: first.nextCursor,
      limit: 2,
    })
    expect(second.items.map(item => item.id)).toEqual([saved[0]])
    expect(second.nextCursor).toBeNull()
    const filtered = await toolAs(pageSchema, 'search_items', {
      q: 'brutalist',
      status: 'inbox',
      tags: ['WARM', 'poster'],
      type: 'note',
    })
    expect(filtered.items.map(item => item.id)).toEqual([saved[1]])
    expect(
      (await toolAs(pageSchema, 'search_items', { status: 'published' })).items,
    ).toEqual([])
  })

  it('list_tags counts every tag in use, and update_item edits only supplied fields', async () => {
    const { item } = await toolAs(savedSchema, 'save_item', {
      creditAuthor: 'Studio',
      description: 'Original',
      note: 'A note',
      tags: ['old', 'shared'],
      type: 'note',
    })
    await toolAs(savedSchema, 'save_item', {
      description: 'Other',
      note: 'Another note',
      tags: ['shared'],
      type: 'note',
    })
    expect(await tool('list_tags')).toEqual([
      { count: 1, name: 'old' },
      { count: 2, name: 'shared' },
    ])
    const updated = await tool('update_item', {
      id: item.id,
      tags: ['New', 'shared'],
      title: 'Titled',
    })
    expect(updated).toMatchObject({
      credit: { label: 'Studio' },
      description: 'Original',
      note: 'A note',
      status: 'inbox',
      tags: ['new', 'shared'],
      title: 'Titled',
    })
    expect(await tool('list_tags')).toEqual([
      { count: 1, name: 'new' },
      { count: 2, name: 'shared' },
    ])
    await expect(
      tool('update_item', { id: 'missing', title: 'x' }),
    ).rejects.toThrow('Item not found')
  })

  it('returns absolute URLs for the lighter versions of an image', async () => {
    images = shrinkingImages()
    const { bytes, contentType } = imageOf('image/png')
    const { item } = await toolAs(savedSchema, 'save_item', {
      description: 'Poster',
      imageBase64: Buffer.from(bytes).toString('base64'),
      imageContentType: contentType,
      type: 'image',
    })
    expect(item.image).toMatchObject({
      displayUrl: expect.stringMatching(
        new RegExp(`^${ORIGIN}/media/items/${item.id}/[\\w-]+/display$`, 'u'),
      ),
      previewUrl: expect.stringMatching(
        new RegExp(`^${ORIGIN}/media/items/${item.id}/[\\w-]+/preview$`, 'u'),
      ),
      url: `${ORIGIN}/media/items/${item.id}`,
    })
  })

  it('keeps the placeholders pages need out of its answers', async () => {
    images = shrinkingImages()
    const { bytes, contentType } = imageOf('image/png')
    const { item } = await toolAs(savedSchema, 'save_item', {
      description: 'Poster',
      imageBase64: Buffer.from(bytes).toString('base64'),
      imageContentType: contentType,
      type: 'image',
    })
    const stored = await ownerItems({ bucket, db }).get(item.id)
    expect(stored?.image).toHaveProperty('placeholder')
    const answer = await (await callTool('get_item', { id: item.id })).text()
    expect(answer).toContain(`/media/items/${item.id}`)
    expect(answer).not.toContain('placeholder')
  })

  it('save_item stores every file of a post in media, in order', async () => {
    const [photo, gif] = [pngImage(1), mp4Clip()]
    vi.mocked(fetchUrl).mockImplementation(url =>
      Promise.resolve(url.endsWith('.mp4') ? gif : photo),
    )
    const { item } = await toolAs(savedSchema, 'save_item', {
      description: 'A post with a photo, a GIF and a scan',
      media: [
        { url: 'https://cdn.example.com/1.png' },
        // Harmless next to a URL: what the server answers counts.
        { contentType: 'video/mp4', url: 'https://cdn.example.com/2.mp4' },
        { base64: btoa('GIF89a'), contentType: 'image/gif' },
      ],
      sourceUrl: 'https://x.com/a/1',
      type: 'image',
    })
    const stored = {
      url: expect.stringMatching(
        new RegExp(`^${ORIGIN}/media/items/${item.id}`, 'u'),
      ),
    }
    expect(item.media).toEqual([
      expect.objectContaining({ ...stored, kind: 'image' }),
      expect.objectContaining({ ...stored, kind: 'video' }),
      expect.objectContaining({ ...stored, kind: 'image' }),
    ])
  })

  it('save_item says which file is wrong and saves nothing', async () => {
    const save = (media: unknown, rest = {}) =>
      tool('save_item', {
        description: 'Post',
        media,
        sourceUrl: 'https://x.com/a/1',
        type: 'image',
        ...rest,
      })
    const good = { base64: PNG_BASE64, contentType: 'image/png' }
    await expect(
      save([good, { base64: PNG_BASE64, contentType: 'video/mp4' }]),
    ).rejects.toThrow('Media 2: Use a PNG')
    await expect(save([{}])).rejects.toThrow('Media 1: Provide exactly one')
    await expect(
      save([good], { imageUrl: 'https://cdn.example.com/1.png' }),
    ).rejects.toThrow('not both')
    await expect(save(new Array(11).fill(good))).rejects.toThrow('at most 10')
    expect(bucket.objects.size).toBe(0)
    expect(await tool('search_items')).toMatchObject({ items: [] })
  })

  describe('base64 files over HTTP', () => {
    const base64File = ({
      bytes,
      contentType,
    }: ReturnType<typeof mp4Clip>) => ({
      base64: Buffer.from(bytes).toString('base64'),
      contentType,
    })
    const post = (...files: { base64: string; contentType: string }[]) => ({
      description: 'Post',
      media: files,
      type: 'image',
    })
    // Pre-encode multi-MB fixtures once so the limit tests don't re-allocate
    // and re-encode ~100 MB of buffers per run.
    const gif3 = imageOf('image/gif', 3 * MB)
    const clip3 = mp4Clip({ size: 3 * MB })
    const img10 = imageOf('image/png', 10 * MB)
    const clip15 = mp4Clip({ size: 15 * MB })
    const clip15Encoded = base64File(clip15)
    const img2Encoded = base64File(imageOf('image/png', 2 * MB))
    const img4Encoded = base64File(imageOf('image/png', 4 * MB))
    const over24Mb = post(clip15Encoded, img4Encoded)

    it.each([
      ['a 3 MB GIF', gif3.bytes.byteLength, base64File(gif3)],
      ['a 3 MB clip', clip3.bytes.byteLength, base64File(clip3)],
      ['the largest image', img10.bytes.byteLength, base64File(img10)],
      ['the largest clip', clip15.bytes.byteLength, clip15Encoded],
    ])('save_item stores %s', async (_, byteLength, encoded) => {
      const { item } = await toolAs(savedSchema, 'save_item', post(encoded))
      expect(item.media).toHaveLength(1)
      const [stored] = bucket.objects.values()
      expect(stored?.byteLength).toBe(byteLength)
    })

    it.each([
      ['an image', base64File(imageOf('image/png', 10 * MB + 1))],
      ['a clip', base64File(mp4Clip({ size: 15 * MB + 1 }))],
    ])('save_item names %s one byte over its limit', async (_, encoded) => {
      await expect(tool('save_item', post(encoded))).rejects.toThrow(
        'Media 1: Use a PNG, JPEG, GIF or WebP image up to 10 MB, or an MP4 clip up to 15 MB.',
      )
      expect(bucket.objects.size).toBe(0)
    })

    it('save_item takes base64 files of up to 17 MB together, and no request over 24 MB', async () => {
      const { item } = await toolAs(
        savedSchema,
        'save_item',
        post(clip15Encoded, img2Encoded),
      )
      expect(item.media).toHaveLength(2)
      const response = await callTool('save_item', over24Mb)
      expect(response.status).toBe(413)
      expect(await response.text()).toContain(
        `must not exceed ${24 * MB} bytes`,
      )
    })

    it('accepts base64 files and enforces the 24 MB cap on the legacy protocol', async () => {
      const { item } = await toolAs(
        savedSchema,
        'save_item',
        post(base64File(pngImage(1))),
        { legacy: true },
      )
      expect(item.media).toHaveLength(1)
      const response = await callTool('save_item', over24Mb, { legacy: true })
      expect(response.status).toBe(413)
    })
  })

  it('formats discarded source details, surfaces unreachable URLs, and masks internal errors', async () => {
    const store = ownerItems({ bucket, db })
    const saved = await toolAs(savedSchema, 'save_item', {
      description: 'Agent description',
      sourceUrl: 'https://example.com/post',
      type: 'link',
    })
    await store.discard([saved.item.id])
    const [discarded] = (await store.discards()).entries
    const rejected = tool('save_item', {
      description: 'Again',
      sourceUrl: 'https://example.com/post',
      type: 'link',
    })
    await expect(rejected).rejects.toThrow('Skip it')
    await expect(rejected).rejects.toThrow('title: Fetched title')
    await expect(rejected).rejects.toThrow(
      'sourceUrl: https://example.com/post',
    )
    await expect(rejected).rejects.toThrow('sourceHost: example.com')
    await expect(rejected).rejects.toThrow(
      `discardedAt: ${new Date(discarded?.discardedAt ?? 0).toISOString()}`,
    )

    vi.mocked(fetchUrl).mockRejectedValueOnce(
      new Error('The URL could not be fetched (HTTP 404).'),
    )
    await expect(
      tool('save_item', {
        description: 'Missing poster',
        imageUrl: 'https://cdn.example.com/missing.png',
        type: 'image',
      }),
    ).rejects.toThrow('HTTP 404')

    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    vi.spyOn(db, 'batch').mockRejectedValueOnce(
      new Error('D1 internal table lock'),
    )
    try {
      await expect(
        tool('save_item', {
          description: 'A note',
          note: 'Hello',
          type: 'note',
        }),
      ).rejects.toThrow('Could not save the item. Try again.')
      expect(errorSpy).toHaveBeenCalledOnce()
    } finally {
      errorSpy.mockRestore()
    }
  })
})

describe('MCP memory tools', () => {
  const saveNote = async (note: string) =>
    (
      await toolAs(savedSchema, 'save_item', {
        description: note,
        note,
        type: 'note',
      })
    ).item.id

  it('save_memory proposes a memory with evidence to the inbox', async () => {
    const evidence = [await saveNote('One'), await saveNote('Two')]
    const memory = await toolAs(memorySchema, 'save_memory', {
      evidence,
      text: ' Warm palettes ',
    })
    expect(memory).toMatchObject({
      evidence,
      origin: 'agent',
      publishedAt: null,
      status: 'inbox',
      text: 'Warm palettes',
    })
    // The owner has not approved it yet.
    expect(await tool('get_taste_profile')).toEqual({
      memories: [],
      notMyTaste: [],
    })
    await ownerMemories(db).publish([memory.id])
    expect(await tool('get_taste_profile', {}, { writes: false })).toEqual({
      memories: [
        {
          createdAt: expect.any(Number),
          evidence,
          id: memory.id,
          text: 'Warm palettes',
        },
      ],
      notMyTaste: [],
    })
  })

  it('save_memory says why it rejects a memory', async () => {
    const { id } = await toolAs(memorySchema, 'save_memory', { text: 'Neon' })
    await expect(tool('save_memory', { text: 'NEON' })).rejects.toThrow(
      'This memory is already waiting in the inbox.',
    )
    await ownerMemories(db).discard([id])
    await expect(tool('save_memory', { text: ' neon ' })).rejects.toThrow(
      'The owner discarded this memory',
    )
    await expect(
      tool('save_memory', { evidence: ['nope'], text: 'Warm' }),
    ).rejects.toThrow('These evidence items do not exist: nope.')
    await expect(
      tool('save_memory', { text: 'a'.repeat(501) }),
    ).rejects.toThrow('500 characters')
    await expect(
      tool('save_memory', { status: 'published', text: 'Warm' }),
    ).rejects.toThrow('status')
    expect(await tool('get_taste_profile')).toEqual({
      memories: [],
      notMyTaste: ['Neon'],
    })
  })

  it('save_memory hides internal errors', async () => {
    vi.spyOn(console, 'error').mockReturnValueOnce()
    vi.spyOn(db, 'batch').mockRejectedValueOnce(new Error('D1_ERROR: secret'))
    await expect(tool('save_memory', { text: 'Warm' })).rejects.toThrow(
      'Could not save the memory. Try again.',
    )
  })

  it('save_memory needs write access', async () => {
    await expect(
      tool('save_memory', { text: 'Warm' }, { writes: false }),
    ).rejects.toThrow('save_memory')
    expect(await ownerMemories(db).list('inbox')).toEqual([])
  })
})
