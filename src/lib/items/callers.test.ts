// @vitest-environment node
// Pins what the server functions callers use do with items, through a real
// (in-memory) D1 database and a fake R2 bucket. Items are created the way
// production creates them: the add form and MCP save_item.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addManualItem } from '@/lib/items/add'
import {
  deleteInbox,
  discardInbox,
  forgetDiscarded,
  getDiscarded,
  getInbox,
  getInboxCount,
  publishInbox,
} from '@/lib/items/inbox-server'
import { loadItemView } from '@/lib/items/item-view'
import { fetchLinkMetadata } from '@/lib/items/link-metadata'
import {
  changeItemVisibility,
  permanentlyDeleteItem,
  saveItemEdits,
} from '@/lib/items/manage-server'
import {
  getGalleryItem,
  listGallery,
  listGalleryTags,
} from '@/lib/items/server'
import { saveItemSchema, saveMcpItem } from '@/lib/mcp/write'
import { createTestD1 } from '@/test/d1'

const { storage, ownerFromHeaders } = vi.hoisted(() => ({
  ownerFromHeaders: vi.fn(),
  storage: {} as { bucket: FakeBucket; db: D1Database },
}))
vi.mock('cloudflare:workers', () => ({
  env: {
    get BUCKET() {
      return storage.bucket
    },
    get DB() {
      return storage.db
    },
  },
}))
vi.mock('@/lib/auth/request', () => ({ ownerFromHeaders }))
vi.mock('@tanstack/react-start/server', () => ({
  getRequestHeaders: () => new Headers(),
}))
vi.mock('@/lib/items/link-metadata', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/items/link-metadata')>()),
  fetchLinkMetadata: vi.fn(),
}))
// Run the declared server middleware before validation and the handler.
vi.mock('@tanstack/react-start', () => ({
  createMiddleware: () => ({ server: (middleware: unknown) => middleware }),
  createServerFn: () => {
    let middleware: ((args: {
      next: () => Promise<unknown>
    }) => Promise<unknown>)[] = []
    let validate = (value: unknown): unknown => value
    const builder = {
      handler:
        (handler: (args: { data: unknown }) => unknown) =>
        (args?: { data: unknown }) => {
          const invoke = async (index: number): Promise<unknown> =>
            index < middleware.length
              ? middleware[index]?.({ next: () => invoke(index + 1) })
              : handler({ data: validate(args?.data) })
          return invoke(0)
        },
      middleware: (value: typeof middleware) => {
        middleware = value
        return builder
      },
      validator: (value: typeof validate) => {
        validate = value
        return builder
      },
    }
    return builder
  },
}))

interface FakeBucket {
  delete: (keys: string | string[]) => Promise<void>
  objects: Map<string, Uint8Array>
  put: (key: string, bytes: Uint8Array) => Promise<object>
}

function fakeBucket(): FakeBucket {
  const objects = new Map<string, Uint8Array>()
  return {
    delete: keys => {
      for (const key of [keys].flat()) {
        objects.delete(key)
      }
      return Promise.resolve()
    },
    objects,
    put: (key, bytes) => {
      objects.set(key, bytes)
      return Promise.resolve({})
    },
  }
}

const PNG = [137, 80, 78, 71, 13, 10, 26, 10, 1]
const OWNER = { email: 'owner@example.com' }

beforeEach(() => {
  vi.clearAllMocks()
  storage.db = createTestD1().db
  storage.bucket = fakeBucket()
  ownerFromHeaders.mockResolvedValue(OWNER)
  vi.mocked(fetchLinkMetadata).mockResolvedValue({
    description: 'Fetched description',
    image: { bytes: new Uint8Array(PNG), contentType: 'image/png' },
    title: 'Fetched title',
  })
})

/** Adds a published item through the owner's add form. */
async function add(fields: Record<string, string | File>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value)
  }
  const result = await addManualItem({ data })
  if ('fieldErrors' in result) {
    throw new Error(JSON.stringify(result.fieldErrors))
  }
  return result
}

const pngFile = (byte = 1) =>
  new File([new Uint8Array([...PNG.slice(0, -1), byte])], 'a.png', {
    type: 'image/png',
  })

/** Saves an inbox item the way an agent does over MCP. */
async function agentSave(fields: Record<string, unknown>) {
  const saved = await saveMcpItem(
    { bucket: storage.bucket as unknown as R2Bucket, db: storage.db },
    saveItemSchema.parse({ description: 'Agent find', ...fields }),
  )
  return saved.item?.id as string
}

const ids = (items: { id: string }[]) => items.map(item => item.id)

describe('visitors', () => {
  it('see published items, their tags and nothing from the inbox', async () => {
    const note = await add({
      note: 'Public note',
      tags: 'Shared, warm',
      type: 'note',
    })
    const inbox = await agentSave({
      sourceUrl: 'https://example.com/private',
      tags: ['private', 'shared'],
      type: 'link',
    })
    const page = await listGallery({ data: {} })
    expect(ids(page.items)).toEqual([note.item.id])
    expect(page.items[0]).toMatchObject({
      note: 'Public note',
      tags: ['shared', 'warm'],
      type: 'note',
    })
    expect(await getGalleryItem({ data: { id: inbox } })).toBeNull()
    expect(await getGalleryItem({ data: { id: note.item.id } })).toMatchObject({
      id: note.item.id,
    })
    expect(await listGalleryTags()).toEqual(['shared', 'warm'])
    expect(await loadItemView(inbox, false)).toBeNull()
    expect(
      ids((await listGallery({ data: { tags: ['private'] } })).items),
    ).toEqual([])
  })

  it('page through published items newest first', async () => {
    const now = vi.spyOn(Date, 'now')
    const added: string[] = []
    // A page holds 48 items; equal timestamps break ties by id.
    for (let i = 0; i < 50; i += 1) {
      now.mockReturnValue(1000 + Math.floor(i / 2))
      // biome-ignore lint/performance/noAwaitInLoops: items need distinct times
      added.push((await add({ note: `Note ${i}`, type: 'note' })).item.id)
    }
    now.mockRestore()
    const first = await listGallery({ data: {} })
    expect(first.items).toHaveLength(48)
    const pages = [first.items]
    let cursor = first.nextCursor
    while (cursor) {
      // biome-ignore lint/performance/noAwaitInLoops: each page needs the last cursor
      const next = await listGallery({ data: { cursor } })
      pages.push(next.items)
      cursor = next.nextCursor
    }
    expect(pages.map(page => page.length)).toEqual([48, 2])
    expect(ids(pages.flat())).toEqual(
      [...added].sort(
        (a, b) =>
          Math.floor(added.indexOf(b) / 2) - Math.floor(added.indexOf(a) / 2) ||
          b.localeCompare(a),
      ),
    )
  })
})

describe('the owner item view', () => {
  it('opens inbox and published items with edit data and every tag in use', async () => {
    await add({ note: 'Public', tags: 'shared', type: 'note' })
    const inbox = await agentSave({
      creditAuthor: 'Studio',
      sourceUrl: 'https://example.com/post',
      tags: ['Poster', 'shared'],
      type: 'link',
    })
    const view = await loadItemView(inbox, true)
    expect(view).toMatchObject({
      editor: {
        creditAuthor: 'Studio',
        creditUrl: '',
        description: 'Agent find',
        id: inbox,
        note: '',
        status: 'inbox',
        tags: ['poster', 'shared'],
        title: 'Fetched title',
      },
      item: {
        credit: { label: 'Studio', url: 'https://example.com/post' },
        id: inbox,
        image: { url: `/media/items/${inbox}` },
        sourceUrl: 'https://example.com/post',
        tags: ['poster', 'shared'],
        type: 'link',
      },
      published: false,
    })
    expect(view?.tags).toEqual(['poster', 'shared'])
    expect(await loadItemView('missing', true)).toBeNull()
  })

  it('saves edits to text, credit and tags, and search follows', async () => {
    const { item } = await add({ note: 'Old note', tags: 'old', type: 'note' })
    await saveItemEdits({
      data: {
        creditAuthor: 'New author',
        creditUrl: 'https://example.com/author',
        description: 'Cerulean study',
        id: item.id,
        note: 'New note',
        tags: [' Poster ', 'POSTER', 'minimal'],
        title: 'Revised',
      },
    })
    expect(await loadItemView(item.id, true)).toMatchObject({
      editor: {
        creditAuthor: 'New author',
        creditUrl: 'https://example.com/author',
        description: 'Cerulean study',
        note: 'New note',
        status: 'published',
        tags: ['minimal', 'poster'],
        title: 'Revised',
      },
      item: {
        credit: { label: 'New author', url: 'https://example.com/author' },
        tags: ['minimal', 'poster'],
        title: 'Revised',
      },
      published: true,
    })
    expect(ids((await listGallery({ data: { q: 'cerulean' } })).items)).toEqual(
      [item.id],
    )
    expect(ids((await listGallery({ data: { q: 'old' } })).items)).toEqual([])
    expect(await listGalleryTags()).toEqual(['minimal', 'poster'])
  })

  it('hides an item from visitors and publishes it again', async () => {
    const { item } = await add({ note: 'Note', tags: 'kept', type: 'note' })
    await changeItemVisibility({ data: { id: item.id, status: 'inbox' } })
    expect(await getGalleryItem({ data: { id: item.id } })).toBeNull()
    expect(await listGalleryTags()).toEqual([])
    expect(await loadItemView(item.id, true)).toMatchObject({
      published: false,
      tags: ['kept'],
    })
    await changeItemVisibility({ data: { id: item.id, status: 'published' } })
    expect(await getGalleryItem({ data: { id: item.id } })).toMatchObject({
      id: item.id,
    })
  })

  it('permanently deletes an item and its stored image', async () => {
    const { item } = await add({
      image: pngFile(),
      tags: 'gone',
      type: 'image',
    })
    expect(storage.bucket.objects.size).toBe(1)
    await permanentlyDeleteItem({ data: { id: item.id } })
    expect(storage.bucket.objects.size).toBe(0)
    expect(await loadItemView(item.id, true)).toBeNull()
    expect((await getDiscarded()).count).toBe(0)
  })
})

describe('the add form', () => {
  it('returns the existing item with merged tags for the same source', async () => {
    const first = await add({
      sourceUrl: 'https://example.com/post',
      tags: 'one',
      type: 'link',
    })
    const second = await add({
      sourceUrl: 'https://example.com/post',
      tags: 'two',
      type: 'link',
    })
    expect(first.duplicate).toBe(false)
    expect(second).toMatchObject({
      duplicate: true,
      item: { id: first.item.id, status: 'published', tags: ['one', 'two'] },
    })
    // The cover stored for the second save is not kept.
    expect([...storage.bucket.objects.keys()]).toEqual([
      `items/${first.item.id}`,
    ])
    const image = await add({ image: pngFile(7), type: 'image' })
    expect(
      await add({ image: pngFile(7), tags: 'x', type: 'image' }),
    ).toMatchObject({
      duplicate: true,
      item: { id: image.item.id, tags: ['x'] },
    })
    expect(storage.bucket.objects.size).toBe(2)
  })
})

describe('the inbox', () => {
  async function fill() {
    const published = (await add({ note: 'Public', type: 'note' })).item.id
    const link = await agentSave({
      sourceUrl: 'https://www.example.com/post',
      tags: ['brutalism'],
      title: 'A post',
      type: 'link',
    })
    // Saved later, so the inbox lists it first.
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000)
    const note = await agentSave({ note: 'An idea', type: 'note' })
    now.mockRestore()
    return { link, note, published }
  }

  it('lists inbox items with their origin and counts them', async () => {
    const { link, note } = await fill()
    const inbox = await getInbox()
    expect(inbox.count).toBe(2)
    expect(ids(inbox.items)).toEqual([note, link])
    expect(inbox.items[1]).toMatchObject({
      origin: 'agent',
      tags: ['brutalism'],
      title: 'A post',
    })
    expect(await getInboxCount()).toBe(2)
  })

  it('publishes a selection and returns how many items it published', async () => {
    const { link, note, published } = await fill()
    expect(
      await publishInbox({ data: { ids: [link, published, 'missing'] } }),
    ).toBe(1)
    expect(ids((await getInbox()).items)).toEqual([note])
    expect(ids((await listGallery({ data: {} })).items)).toContain(link)
    expect(await listGalleryTags()).toEqual(['brutalism'])
  })

  it('discards a selection, records entries and keeps agents from saving it again', async () => {
    const { link, note, published } = await fill()
    expect(storage.bucket.objects.has(`items/${link}`)).toBe(true)
    expect(
      await discardInbox({ data: { ids: [link, note, published, 'missing'] } }),
    ).toBe(2)
    expect(storage.bucket.objects.has(`items/${link}`)).toBe(false)
    expect(await getInboxCount()).toBe(0)
    expect(await getGalleryItem({ data: { id: published } })).not.toBeNull()
    // The note has no source to match, so only the link is remembered.
    const discarded = await getDiscarded()
    expect(discarded).toMatchObject({
      count: 1,
      entries: [
        {
          sourceHost: 'example.com',
          sourceUrl: 'https://www.example.com/post',
          title: 'A post',
        },
      ],
    })
    await expect(
      agentSave({ sourceUrl: 'https://www.example.com/post', type: 'link' }),
    ).rejects.toThrow('discarded')
    const entry = discarded.entries[0]?.id as number
    expect(await forgetDiscarded({ data: { id: entry } })).toBe(true)
    expect(await forgetDiscarded({ data: { id: entry } })).toBe(false)
    expect(
      await agentSave({
        sourceUrl: 'https://www.example.com/post',
        type: 'link',
      }),
    ).toEqual(expect.any(String))
  })

  it('forgets a discard entry when the owner adds that source by hand', async () => {
    const { link } = await fill()
    await discardInbox({ data: { ids: [link] } })
    expect((await getDiscarded()).count).toBe(1)
    await add({ sourceUrl: 'https://www.example.com/post', type: 'link' })
    expect((await getDiscarded()).count).toBe(0)
  })

  it('deletes a selection without remembering it', async () => {
    const { link, note } = await fill()
    expect(await deleteInbox({ data: { ids: [link, note] } })).toBe(2)
    expect(storage.bucket.objects.has(`items/${link}`)).toBe(false)
    expect(await getInboxCount()).toBe(0)
    expect((await getDiscarded()).count).toBe(0)
    await agentSave({ sourceUrl: 'https://www.example.com/post', type: 'link' })
    expect(await getInboxCount()).toBe(1)
  })
})
