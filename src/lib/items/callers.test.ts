// Verifies how item server functions and loadItemView wire callers to D1/R2.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addManualItem } from '@/lib/items/add'
import { itemIdSchema } from '@/lib/items/edit-input'
import {
  deleteInbox,
  discardInbox,
  forgetDiscarded,
  getDiscarded,
  getInbox,
  publishInbox,
} from '@/lib/items/inbox-server'
import { loadItemView } from '@/lib/items/item-view'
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
import { fakeBucket, fakeImages, pngImage } from '@/test/items'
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

const PAGE_HTML =
  '<html><head><title>Fetched title</title><meta property="og:image" content="https://cdn.example.com/cover.png"></head></html>'

beforeEach(() => {
  vi.clearAllMocks()
  storage.db = createTestD1().db
  storage.bucket = fakeBucket()
  ownerFromHeaders.mockResolvedValue({ email: 'owner@example.com' })
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      Promise.resolve(
        url.endsWith('.png')
          ? new Response(pngImage(1).bytes, {
              headers: { 'content-type': 'image/png' },
            })
          : new Response(PAGE_HTML, {
              headers: { 'content-type': 'text/html' },
            }),
      ),
    ),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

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

async function agentSave(fields: Record<string, unknown>) {
  const saved = await saveMcpItem(
    { bucket: storage.bucket, db: storage.db, images: fakeImages() },
    saveItemSchema.parse({ description: 'Agent find', ...fields }),
  )
  return saved.item.id
}

const ids = (items: { id: string }[]) => items.map(item => item.id)

describe('item server function wiring', () => {
  it('isolates visitor reads from inbox items and loads full owner views', async () => {
    const note = await add({
      note: 'Public note',
      tags: 'Shared, warm',
      type: 'note',
    })
    const inbox = await agentSave({
      creditAuthor: 'Studio',
      sourceUrl: 'https://example.com/private',
      tags: ['Private', 'shared'],
      type: 'link',
    })
    expect(ids((await listGallery({ data: {} })).items)).toEqual([note.item.id])
    expect(await getGalleryItem({ data: { id: inbox } })).toBeNull()
    expect(await getGalleryItem({ data: { id: note.item.id } })).toMatchObject({
      id: note.item.id,
    })
    expect(await listGalleryTags()).toEqual(['shared', 'warm'])
    expect(await loadItemView(inbox, false)).toBeNull()
    expect(await loadItemView('missing', true)).toBeNull()
    expect(await loadItemView(inbox, true)).toMatchObject({
      editor: {
        creditAuthor: 'Studio',
        description: 'Agent find',
        id: inbox,
        status: 'inbox',
        tags: ['private', 'shared'],
        title: 'Fetched title',
      },
      published: false,
      tags: ['private', 'shared', 'warm'],
    })
  })

  it('passes the cursor on, so visitors reach the page after the first', async () => {
    // A page holds 48 items.
    await storage.db.batch(
      Array.from({ length: 50 }, (_, index) =>
        storage.db
          .prepare(
            `INSERT INTO items (id, type, note, origin, status, created_at,
               updated_at, published_at)
             VALUES (?1, 'note', 'Note', 'manual', 'published', ?2, ?2, ?2)`,
          )
          .bind(`note-${index}`, index),
      ),
    )
    const first = await listGallery({ data: {} })
    expect(first.items).toHaveLength(48)
    const cursor = first.nextCursor ?? undefined
    const second = await listGallery({ data: { cursor } })
    expect(ids(second.items)).toEqual(['note-1', 'note-0'])
    expect(second.nextCursor).toBeNull()
  })

  it.each([
    ['has no key', 'garbage'],
    ['is too long', `1.${'x'.repeat(511)}`],
    ['is not text', 5],
  ])('starts from the first page when the cursor %s', async (_, cursor) => {
    const { item } = await add({ note: 'Only one', type: 'note' })
    expect(await callUnchecked(listGallery, { cursor })).toMatchObject({
      items: [{ id: item.id }],
      nextCursor: null,
    })
  })

  it('reads a cursor of 512 characters', async () => {
    await add({ note: 'Only one', type: 'note' })
    const cursor = `1.${'x'.repeat(510)}`
    expect((await listGallery({ data: { cursor } })).items).toEqual([])
  })

  it('drops the tags over the limit before it reads', async () => {
    const tags = Array.from({ length: 21 }, (_, index) => `tag-${index}`)
    const { item } = await add({
      note: 'Has the first 20',
      tags: tags.slice(0, 20).join(','),
      type: 'note',
    })
    expect(ids((await listGallery({ data: { tags } })).items)).toEqual([
      item.id,
    ])
  })

  it.each([false, true])(
    'finds nothing under an id no item can have, owner: %s',
    async signedIn => {
      expect(await loadItemView('x'.repeat(201), signedIn)).toBeNull()
    },
  )

  it.each([
    ['empty', { id: '' }],
    ['too long', { id: 'x'.repeat(201) }],
    ['not text', { id: 5 }],
    ['missing', undefined],
  ])('rejects an item id that is %s before reading', async (_, input) => {
    const prepare = vi.spyOn(storage.db, 'prepare')
    await expect(callUnchecked(getGalleryItem, input)).rejects.toThrow()
    expect(prepare).not.toHaveBeenCalled()
  })

  it('reports what is wrong with the input as the text of the error', async () => {
    const issues = itemIdSchema.safeParse({ id: '' }).error?.issues
    await expect(
      callUnchecked(getGalleryItem, { id: '' }),
    ).rejects.toMatchObject({
      message: JSON.stringify(issues, null, 2),
    })
  })

  it('opens the editor of an item without a title or credit with empty text', async () => {
    const { item } = await add({ note: 'Untitled', type: 'note' })
    expect(await loadItemView(item.id, true)).toMatchObject({
      editor: { creditAuthor: '', creditUrl: '', note: 'Untitled', title: '' },
    })
  })

  it('wires edits, visibility changes and permanent deletes to storage', async () => {
    const file = new File([pngImage(1).bytes], 'a.png', { type: 'image/png' })
    const { item } = await add({ image: file, tags: 'old', type: 'image' })
    await saveItemEdits({
      data: {
        creditAuthor: 'New author',
        creditUrl: 'https://example.com/author',
        description: 'Cerulean study',
        id: item.id,
        note: 'New note',
        tags: ['Poster'],
        title: 'Revised',
      },
    })
    expect(await loadItemView(item.id, true)).toMatchObject({
      editor: { tags: ['poster'], title: 'Revised' },
      published: true,
    })
    await changeItemVisibility({ data: { id: item.id, status: 'inbox' } })
    expect(await getGalleryItem({ data: { id: item.id } })).toBeNull()
    await changeItemVisibility({ data: { id: item.id, status: 'published' } })
    expect(await getGalleryItem({ data: { id: item.id } })).not.toBeNull()
    await permanentlyDeleteItem({ data: { id: item.id } })
    expect(storage.bucket.objects.size).toBe(0)
    expect(await loadItemView(item.id, true)).toBeNull()
  })

  it('wires inbox listing, publishing, discarding, forgetting and deletion', async () => {
    const link = await agentSave({
      sourceUrl: 'https://www.example.com/post',
      tags: ['brutalism'],
      title: 'A post',
      type: 'link',
    })
    const note = await agentSave({ note: 'Idea', type: 'note' })
    const extra = await agentSave({ note: 'Extra', type: 'note' })
    expect((await getInbox()).count).toBe(3)
    expect(await publishInbox({ data: { ids: [note] } })).toBe(1)
    expect(await deleteInbox({ data: { ids: [extra] } })).toBe(1)
    expect(await discardInbox({ data: { ids: [link] } })).toBe(1)
    expect(storage.bucket.objects.has(`items/${link}`)).toBe(false)
    const discarded = await getDiscarded()
    expect(discarded.count).toBe(1)
    expect(
      await forgetDiscarded({ data: { id: discarded.entries[0]?.id ?? 0 } }),
    ).toBe(true)
    expect((await getDiscarded()).count).toBe(0)
  })
})
