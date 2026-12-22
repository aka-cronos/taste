// @vitest-environment node
// Pins what MCP clients get from the item tools, through the MCP handler and
// a real (in-memory) D1 database.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PublicFetcher } from '@/lib/items/fetch-url'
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

const fetchUrl: PublicFetcher = vi.fn().mockResolvedValue({
  bytes: new TextEncoder().encode(
    '<html><head><title>Fetched title</title><meta name="description" content="Fetched"></head></html>',
  ),
  contentType: 'text/html',
})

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

async function tool<T>(
  name: string,
  args: object = {},
  options: CallOptions = {},
): Promise<T> {
  const response = await callTool(name, args, options)
  const body = await response.text()
  // The previous protocol answers with a one-message event stream.
  const { error, result } = JSON.parse(body.slice(body.indexOf('{'))) as {
    error?: { message: string }
    result: { content: { text: string }[]; isError?: boolean }
  }
  if (error) {
    throw new Error(error.message)
  }
  const text = result.content[0]?.text ?? ''
  if (result.isError) {
    throw new Error(text)
  }
  return JSON.parse(text) as T
}

interface Saved {
  duplicate: boolean
  item: { id: string; tags: string[] } & Record<string, unknown>
}

const PNG_BASE64 = btoa(String.fromCharCode(137, 80, 78, 71, 13, 10, 26, 10, 1))

describe('MCP item tools', () => {
  it('save_item saves to the inbox and returns the item with absolute image URLs', async () => {
    const saved = await tool<Saved>('save_item', {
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
    const again = await tool<Saved>('save_item', {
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
    const { item } = await tool<Saved>('save_item', {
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
      const { item } = await tool<Saved>('save_item', {
        description: `Brutalist ${i}`,
        note: `Note ${i}`,
        tags,
        type: 'note',
      })
      saved.push(item.id)
    }
    now.mockRestore()
    const first = await tool<{
      items: { id: string; status: string }[]
      nextCursor: string | null
    }>('search_items', { limit: 2 })
    expect(first.items.map(item => item.id)).toEqual([saved[2], saved[1]])
    expect(first.items.map(item => item.status)).toEqual(['inbox', 'inbox'])
    const second = await tool<typeof first>('search_items', {
      cursor: first.nextCursor,
      limit: 2,
    })
    expect(second.items.map(item => item.id)).toEqual([saved[0]])
    expect(second.nextCursor).toBeNull()
    const filtered = await tool<typeof first>('search_items', {
      q: 'brutalist',
      status: 'inbox',
      tags: ['WARM', 'poster'],
      type: 'note',
    })
    expect(filtered.items.map(item => item.id)).toEqual([saved[1]])
    expect(
      (await tool<typeof first>('search_items', { status: 'published' })).items,
    ).toEqual([])
  })

  it('list_tags counts every tag in use, and update_item edits only supplied fields', async () => {
    const { item } = await tool<Saved>('save_item', {
      creditAuthor: 'Studio',
      description: 'Original',
      note: 'A note',
      tags: ['old', 'shared'],
      type: 'note',
    })
    await tool<Saved>('save_item', {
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
    const { item } = await tool<{ item: { id: string; image: object } }>(
      'save_item',
      {
        description: 'Poster',
        imageBase64: Buffer.from(bytes).toString('base64'),
        imageContentType: contentType,
        type: 'image',
      },
    )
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

  it('save_item stores every file of a post in media, in order', async () => {
    const [photo, gif] = [pngImage(1), mp4Clip()]
    vi.mocked(fetchUrl).mockImplementation(url =>
      Promise.resolve(url.endsWith('.mp4') ? gif : photo),
    )
    const { item } = await tool<Saved>('save_item', {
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

  describe.each([
    { legacy: false, protocol: PROTOCOL },
    { legacy: true, protocol: LEGACY_PROTOCOL },
  ])('base64 files over HTTP ($protocol)', ({ legacy }) => {
    const base64File = ({
      bytes,
      contentType,
    }: ReturnType<typeof mp4Clip>) => ({
      base64: Buffer.from(bytes).toString('base64'),
      contentType,
    })
    const post = (...files: ReturnType<typeof mp4Clip>[]) => ({
      description: 'Post',
      media: files.map(base64File),
      type: 'image',
    })

    it.each([
      ['a 3 MB GIF', imageOf('image/gif', 3 * MB)],
      ['a 3 MB clip', mp4Clip({ size: 3 * MB })],
      ['the largest image', imageOf('image/png', 10 * MB)],
      ['the largest clip', mp4Clip({ size: 15 * MB })],
    ])('save_item stores %s', async (_, file) => {
      const { item } = await tool<Saved>('save_item', post(file), { legacy })
      expect(item.media).toHaveLength(1)
      const [stored] = bucket.objects.values()
      expect(stored?.byteLength).toBe(file.bytes.byteLength)
    })

    it.each([
      ['an image', imageOf('image/png', 10 * MB + 1)],
      ['a clip', mp4Clip({ size: 15 * MB + 1 })],
    ])('save_item names %s one byte over its limit', async (_, file) => {
      await expect(tool('save_item', post(file), { legacy })).rejects.toThrow(
        'Media 1: Use a PNG, JPEG, GIF or WebP image up to 10 MB, or an MP4 clip up to 15 MB.',
      )
      expect(bucket.objects.size).toBe(0)
    })

    it('save_item takes base64 files of up to 17 MB together, and no request over 24 MB', async () => {
      const clip = mp4Clip({ size: 15 * MB })
      const { item } = await tool<Saved>(
        'save_item',
        post(clip, imageOf('image/png', 2 * MB)),
        { legacy },
      )
      expect(item.media).toHaveLength(2)
      const response = await callTool(
        'save_item',
        post(clip, imageOf('image/png', 4 * MB)),
        { legacy },
      )
      expect(response.status).toBe(413)
      expect(await response.text()).toContain(
        `must not exceed ${24 * MB} bytes`,
      )
    })
  })
})

describe('MCP memory tools', () => {
  const saveNote = async (note: string) =>
    (await tool<Saved>('save_item', { description: note, note, type: 'note' }))
      .item.id

  it('save_memory proposes a memory with evidence to the inbox', async () => {
    const evidence = [await saveNote('One'), await saveNote('Two')]
    const memory = await tool<{ id: string }>('save_memory', {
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
    const { id } = await tool<{ id: string }>('save_memory', { text: 'Neon' })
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
