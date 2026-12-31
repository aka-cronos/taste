import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OwnerItem } from '@/lib/items/model'
import type { NewItem, OwnerItems } from '@/lib/items/store'
import { publicItems } from '@/lib/items/store'
import { countRows } from '@/test/d1'
import type { ItemFixture } from '@/test/items'
import { addItem, createTestStore, duringNextPut, pngImage } from '@/test/items'

let test: ReturnType<typeof createTestStore>
let store: OwnerItems

beforeEach(() => {
  test = createTestStore()
  ;({ store } = test)
})

const add = (fixture: ItemFixture = {}) => addItem(store, fixture)
const ids = (items: { id: string }[]) => items.map(item => item.id)
const count = (table: string) => countRows(test.sqlite, table)
const keyOf = (item: OwnerItem) =>
  decodeURIComponent(item.image?.url.replace('/media/', '') ?? '')

const newItem = (fields: Partial<NewItem> = {}): NewItem => ({
  creditAuthor: null,
  creditUrl: null,
  description: '',
  note: 'A note',
  origin: 'manual',
  sourceUrl: null,
  status: 'published',
  tags: [],
  title: null,
  type: 'note',
  ...fields,
})

describe('publicItems', () => {
  it('cannot reach inbox items through list, get, tags or media visibility', async () => {
    const published = await add({ tags: ['shared'], type: 'image' })
    const inbox = await add({
      description: 'secret',
      status: 'inbox',
      tags: ['private', 'shared'],
      type: 'image',
    })
    const visitor = publicItems(test.db)
    expect(ids((await visitor.list()).items)).toEqual([published.id])
    expect(ids((await visitor.list({ q: 'secret' })).items)).toEqual([])
    expect(ids((await visitor.list({ tags: ['private'] })).items)).toEqual([])
    expect(await visitor.get(inbox.id)).toBeNull()
    expect(await visitor.get(published.id)).toMatchObject({
      id: published.id,
    })
    expect(await visitor.tags()).toEqual(['shared'])
    expect(await visitor.mediaVisibility(keyOf(published))).toBe('public')
    expect(await visitor.mediaVisibility(keyOf(inbox))).toBe('private')
    expect(await visitor.mediaVisibility('items/unknown')).toBe('missing')
  })

  it('returns gallery items only, without owner fields', async () => {
    const item = await add({ creditAuthor: 'Studio', tags: ['b', 'a'] })
    const read = await publicItems(test.db).get(item.id)
    expect(read).toMatchObject({
      credit: { label: 'Studio' },
      tags: ['a', 'b'],
    })
    for (const field of ['status', 'origin', 'creditAuthor', 'creditUrl']) {
      expect(read).not.toHaveProperty(field)
    }
  })
})

describe('ownerItems reads', () => {
  it('opens an item in one query as an OwnerItem with the stored credit', async () => {
    const saved = await add({
      creditAuthor: 'Studio',
      origin: 'agent',
      sourceUrl: 'https://example.com/post',
      status: 'inbox',
      tags: ['Poster'],
      type: 'link',
    })
    const prepare = vi.spyOn(test.db, 'prepare')
    const item = await store.get(saved.id)
    expect(prepare).toHaveBeenCalledOnce()
    expect(item).toEqual({
      credit: { label: 'Studio', url: 'https://example.com/post' },
      creditAuthor: 'Studio',
      creditUrl: null,
      description: '',
      id: saved.id,
      image: null,
      media: [],
      note: null,
      origin: 'agent',
      publishedAt: 1_700_000_000_000,
      sourceUrl: 'https://example.com/post',
      status: 'inbox',
      tags: ['poster'],
      title: null,
      type: 'link',
    })
    expect(await store.get('missing')).toBeNull()
  })

  it('pages through both statuses at equal timestamps', async () => {
    const a = await add({ status: 'inbox' })
    const b = await add({})
    const c = await add({ status: 'inbox' })
    const expected = ids([a, b, c]).sort().reverse()
    const first = await store.list({ limit: 2 })
    const second = await store.list({
      cursor: first.nextCursor ?? '',
      limit: 2,
    })
    expect([...ids(first.items), ...ids(second.items)]).toEqual(expected)
    expect(second.nextCursor).toBeNull()
    expect(ids((await store.list({ status: 'published' })).items)).toEqual([
      b.id,
    ])
  })

  it('pages items in any status by activity, with and without filters', async () => {
    const saved: OwnerItem[] = []
    for (const [createdAt, status, type, tags] of [
      [1, 'published', 'note', ['a', 'b']],
      [2, 'inbox', 'image', ['a']],
      [2, 'published', 'image', ['a', 'b']],
      [3, 'inbox', 'note', ['b', 'a', 'c']],
      [4, 'inbox', 'note', []],
    ] as const) {
      saved.push(
        // biome-ignore lint/performance/noAwaitInLoops: items need distinct times
        await add({ createdAt, status, tags: [...tags], type }),
      )
    }
    const [first] = saved
    // Published last, so it leads although a later item was saved after it.
    const now = vi.spyOn(Date, 'now').mockReturnValue(9)
    await store.setStatus([saved[3]?.id ?? ''], 'published')
    now.mockRestore()
    const read = async (input: Parameters<OwnerItems['list']>[0]) => {
      const found: string[] = []
      let cursor: string | undefined
      do {
        // biome-ignore lint/performance/noAwaitInLoops: each page needs the last cursor
        const page = await store.list({ ...input, cursor, limit: 1 })
        found.push(...ids(page.items))
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      return found
    }
    const tied = ids(saved.slice(1, 3)).sort().reverse()
    const all = [saved[3]?.id, saved[4]?.id, ...tied, first?.id]
    expect(await read({})).toEqual(all)
    expect(ids((await store.list()).items)).toEqual(all)
    expect(await read({ type: 'image' })).toEqual(tied)
    const both = [saved[3]?.id, saved[2]?.id, first?.id]
    expect(await read({ tags: ['a', 'b'] })).toEqual(both)
    expect(await read({ tags: ['b', 'A', 'b '] })).toEqual(both)
    expect(await read({ tags: ['a', 'absent'] })).toEqual([])
    expect(await read({ tags: [] })).toEqual(all)
    expect(await read({ status: 'published', tags: ['a', 'b'] })).toEqual(both)
    expect(await read({ status: 'inbox', tags: ['a'] })).toEqual([saved[1]?.id])
  })

  it('counts items by status', async () => {
    expect([await store.count(), await store.count('inbox')]).toEqual([0, 0])
    await add({})
    await add({})
    await add({ status: 'inbox' })
    expect(await store.count()).toBe(3)
    expect(await store.count('inbox')).toBe(1)
    expect(await store.count('published')).toBe(2)
  })

  it('finds the pending images of one item, in the order of their keys', async () => {
    const files = [1, 2, 3].map(n => ({
      ...pngImage(n),
      contentHash: `file-${n}`,
    }))
    const item = await add({ media: files, type: 'image' })
    const other = await add({ type: 'image' })
    const note = await add({})
    const keys = async (input: { after?: string; itemId?: string }) =>
      (await store.pendingImages({ ...input, limit: 10 })).map(({ key }) => key)
    const own = await keys({ itemId: item.id })
    expect(own).toHaveLength(3)
    expect(own).toEqual([...own].sort())
    expect(await keys({ after: own[0], itemId: item.id })).toEqual(own.slice(1))
    expect(
      await store.pendingImages({ itemId: item.id, limit: 2 }),
    ).toHaveLength(2)
    expect(await keys({ itemId: note.id })).toEqual([])
    expect(await keys({ itemId: 'missing' })).toEqual([])
    expect(await keys({})).toEqual([...own, `items/${other.id}`].sort())
    const settled = own[1] ?? ''
    await store.addPlaceholder(settled, null)
    expect(await keys({ itemId: item.id })).toEqual(own)
    await store.addVariants(settled, { originalBytes: 9 })
    expect(await keys({ itemId: item.id })).toEqual([own[0], own[2]])
  })

  it('orders the inbox by when items were saved', async () => {
    const hidden = await add({ createdAt: 1 })
    const newer = await add({ createdAt: 2, status: 'inbox' })
    // Hidden again after publishing: it keeps its publication date.
    await store.setStatus([hidden.id], 'inbox')
    const inbox = await store.list({ order: 'saved', status: 'inbox' })
    expect(ids(inbox.items)).toEqual([newer.id, hidden.id])
    expect(await store.count('inbox')).toBe(2)
    expect(await store.count()).toBe(2)
  })

  it('lists every tag in use with its count, in any status', async () => {
    await add({ status: 'inbox', tags: ['private', 'Shared'] })
    await add({ tags: ['shared'] })
    expect(await store.tags()).toEqual([
      { count: 1, name: 'private' },
      { count: 2, name: 'shared' },
    ])
  })

  it('finds the item with a source', async () => {
    const link = await add({ sourceUrl: 'https://example.com/a', type: 'link' })
    const image = await add({ contentHash: 'hash', type: 'image' })
    expect(
      await store.find({
        contentHashes: [],
        sourceUrl: 'https://example.com/a',
      }),
    ).toMatchObject({ id: link.id })
    expect(
      await store.find({ contentHashes: ['hash'], sourceUrl: null }),
    ).toMatchObject({ id: image.id })
    expect(await store.find({ contentHashes: [], sourceUrl: null })).toBeNull()
  })
})

describe('ownerItems.save', () => {
  it('stores normalized tags, the image and its dimensions', async () => {
    const { duplicate, item } = await store.save(
      newItem({
        media: [
          { ...pngImage(1, { height: 600, width: 400 }), contentHash: null },
        ],
        tags: [' Poster ', 'POSTER', 'Warm  Tones', ''],
        type: 'image',
      }),
    )
    expect(duplicate).toBe(false)
    expect(item).toMatchObject({
      image: { height: 600, url: `/media/items/${item.id}`, width: 400 },
      tags: ['poster', 'warm tones'],
    })
    expect([...test.bucket.objects.keys()]).toEqual([`items/${item.id}`])
    expect(
      test.sqlite.prepare('SELECT name FROM tags ORDER BY name').all(),
    ).toEqual([{ name: 'poster' }, { name: 'warm tones' }])
  })

  it.each([
    ['source URL', 'https://example.com/post', null, 'link'],
    ['original image', null, 'same-hash', 'image'],
  ] as const)(
    'returns the item with the same %s with merged tags, and keeps one image',
    async (_, sourceUrl, contentHash, type) => {
      const media = [{ ...pngImage(), contentHash }]
      const save = (tags: string[]) =>
        store.save(newItem({ media, sourceUrl, tags, type }))
      const first = await save(['one'])
      const second = await save(['two'])
      expect(second).toMatchObject({
        duplicate: true,
        item: { id: first.item.id, tags: ['one', 'two'] },
      })
      expect(count('items')).toBe(1)
      expect([...test.bucket.objects.keys()]).toEqual([
        `items/${first.item.id}`,
      ])
    },
  )

  it('keeps one item when the same source is saved concurrently', async () => {
    const saves = await Promise.all(
      ['a', 'b', 'c'].map(tag =>
        store.save(
          newItem({
            media: [{ ...pngImage(), contentHash: null }],
            sourceUrl: 'https://example.com/post',
            tags: [tag],
            type: 'link',
          }),
        ),
      ),
    )
    expect(saves.filter(saved => !saved.duplicate)).toHaveLength(1)
    expect(new Set(saves.map(saved => saved.item.id)).size).toBe(1)
    const [item] = saves
    expect(await store.get(item?.item.id ?? '')).toMatchObject({
      tags: ['a', 'b', 'c'],
    })
    expect([...test.bucket.objects.keys()]).toEqual([`items/${item?.item.id}`])
  })

  it('leaves nothing behind when its batch fails midway', async () => {
    await add({ sourceUrl: 'https://example.com/old', status: 'inbox' })
    await store.discard((await store.list()).items.map(item => item.id))
    const prepare = test.db.prepare.bind(test.db)
    // The tag links fail after the item, the discard removal and the tags.
    vi.spyOn(test.db, 'prepare').mockImplementation(sql =>
      prepare(
        sql.includes('INSERT INTO item_tags')
          ? 'INSERT INTO item_tags (item_id, tag_id) VALUES (NULL, ?4)'
          : sql,
      ),
    )
    await expect(
      store.save(
        newItem({
          media: [{ ...pngImage(), contentHash: null }],
          sourceUrl: 'https://example.com/old',
          tags: ['new'],
          type: 'link',
        }),
      ),
    ).rejects.toThrow()
    expect(count('items')).toBe(0)
    expect(count('tags')).toBe(0)
    expect(count('discards')).toBe(1)
    expect(test.bucket.objects.size).toBe(0)
  })

  it('rejects a discarded source atomically in the save batch even if discarded during upload', async () => {
    const sourceUrl = 'https://example.com/race'
    const existing = await add({
      contentHash: 'race-hash',
      origin: 'agent',
      sourceUrl,
      status: 'inbox',
      type: 'image',
    })
    // Simulate the owner discarding the item while a concurrent agent save
    // is uploading its image to R2 before running its D1 batch.
    duringNextPut(test.bucket, () => store.discard([existing.id]))

    const result = await store.save(
      newItem({
        media: [{ ...pngImage(9), contentHash: 'race-hash' }],
        origin: 'agent',
        sourceUrl,
        status: 'inbox',
        tags: ['should-not-exist'],
        type: 'image',
      }),
      'reject',
    )
    expect(result).toMatchObject({
      discarded: { sourceUrl },
    })
    expect(count('items')).toBe(0)
    expect(count('tags')).toBe(0)
    expect(count('item_tags')).toBe(0)
    expect(count('discards')).toBe(1)
    expect(test.bucket.objects.size).toBe(0)
  })

  it('does not mask a discard rejection if unused R2 cleanup fails', async () => {
    const sourceUrl = 'https://example.com/cleanup-fail'
    const existing = await add({ sourceUrl, status: 'inbox', type: 'link' })
    await store.discard([existing.id])
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    test.bucket.delete.mockRejectedValueOnce(new Error('R2 delete failed'))
    try {
      const result = await store.save(
        newItem({
          media: [{ ...pngImage(2), contentHash: null }],
          origin: 'agent',
          sourceUrl,
          status: 'inbox',
          type: 'link',
        }),
        'reject',
      )
      expect(result).toMatchObject({ discarded: { sourceUrl } })
      expect(errorSpy).toHaveBeenCalledOnce()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('allows an owner save with clear policy to resave a source discarded during upload', async () => {
    const sourceUrl = 'https://example.com/manual-resave'
    const existing = await add({
      contentHash: 'resave-hash',
      origin: 'agent',
      sourceUrl,
      status: 'inbox',
      type: 'image',
    })
    duringNextPut(test.bucket, () => store.discard([existing.id]))

    const result = await store.save(
      newItem({
        media: [{ ...pngImage(4), contentHash: 'resave-hash' }],
        origin: 'manual',
        sourceUrl,
        status: 'published',
        tags: ['kept'],
        type: 'image',
      }),
      'clear',
    )
    expect(result).toMatchObject({
      duplicate: false,
      item: { status: 'published', tags: ['kept'] },
    })
    expect(count('items')).toBe(1)
    expect(count('discards')).toBe(0)
    expect(test.bucket.objects.size).toBe(1)
  })
})

describe('ownerItems writes on existing items', () => {
  it('updates only the given fields, storing empty optional text as null', async () => {
    const item = await add({
      creditAuthor: 'Studio',
      description: 'Kept',
      note: 'Old note',
      tags: ['old'],
      title: 'Old',
    })
    expect(
      await store.update(item.id, {
        creditAuthor: '',
        note: 'New',
        title: 'T',
      }),
    ).toMatchObject({
      creditAuthor: null,
      description: 'Kept',
      note: 'New',
      tags: ['old'],
      title: 'T',
    })
    expect(await store.update(item.id, { tags: ['Fresh'] })).toMatchObject({
      tags: ['fresh'],
      title: 'T',
    })
    expect(await store.update('missing', { tags: ['ghost'] })).toBeNull()
    expect(await store.tags()).toEqual([{ count: 1, name: 'fresh' }])
  })

  it('deletes tags no item uses any more on update, remove and discard', async () => {
    const a = await add({ tags: ['only-a', 'shared'] })
    const b = await add({ status: 'inbox', tags: ['only-b', 'shared'] })
    const c = await add({ status: 'inbox', tags: ['only-c'] })
    const names = async () => (await store.tags()).map(tag => tag.name)
    await store.update(a.id, { tags: ['shared'] })
    expect(await names()).toEqual(['only-b', 'only-c', 'shared'])
    await store.remove([b.id])
    expect(await names()).toEqual(['only-c', 'shared'])
    await store.discard([c.id])
    expect(await names()).toEqual(['shared'])
    expect(count('tags')).toBe(1)
  })

  it('setStatus returns how many items changed and keeps the first publication date', async () => {
    const inbox = await add({ createdAt: 5, status: 'inbox' })
    const published = await add({ createdAt: 1 })
    vi.spyOn(Date, 'now').mockReturnValue(10)
    expect(
      await store.setStatus([inbox.id, published.id, 'missing'], 'published'),
    ).toBe(1)
    expect(await store.setStatus([published.id], 'inbox')).toBe(1)
    expect(await store.setStatus([published.id], 'published')).toBe(1)
    vi.restoreAllMocks()
    expect((await store.get(inbox.id))?.publishedAt).toBe(10)
    expect((await store.get(published.id))?.publishedAt).toBe(1)
    expect(await store.setStatus([], 'published')).toBe(0)
  })

  it('remove deletes items in any status with their images and remembers nothing', async () => {
    const published = await add({
      sourceUrl: 'https://example.com/a',
      type: 'image',
    })
    const inbox = await add({ status: 'inbox', type: 'image' })
    const note = await add({})
    expect(test.bucket.objects.size).toBe(2)
    expect(await store.remove([published.id, inbox.id, 'missing'])).toBe(2)
    expect(test.bucket.objects.size).toBe(0)
    expect(ids((await store.list()).items)).toEqual([note.id])
    expect(count('items_fts')).toBe(1)
    expect((await store.discards()).count).toBe(0)
    expect(await store.remove(['missing'])).toBe(0)
  })

  it('discard deletes inbox items only and records an entry for each source', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(5000)
    const link = await add({
      origin: 'agent',
      sourceUrl: 'https://www.example.com/post',
      status: 'inbox',
      title: 'A post',
      type: 'link',
    })
    const image = await add({
      contentHash: 'hash-image',
      description: 'Warm brutalist poster',
      status: 'inbox',
      type: 'image',
    })
    const note = await add({ status: 'inbox' })
    const published = await add({ sourceUrl: 'https://example.com/kept' })
    vi.spyOn(Date, 'now').mockReturnValue(5000)
    expect(
      await store.discard([link.id, image.id, note.id, published.id, 'x']),
    ).toBe(3)
    vi.restoreAllMocks()
    expect(test.bucket.objects.size).toBe(0)
    expect(ids((await store.list()).items)).toEqual([published.id])
    // The note has neither a source nor an image, so there is nothing to match.
    const { count: total, entries } = await store.discards()
    expect(total).toBe(2)
    expect(entries).toEqual(
      expect.arrayContaining([
        {
          discardedAt: 5000,
          id: expect.any(Number),
          sourceHost: 'example.com',
          sourceUrl: 'https://www.example.com/post',
          title: 'A post',
        },
        {
          discardedAt: 5000,
          id: expect.any(Number),
          sourceHost: null,
          sourceUrl: null,
          title: 'Warm brutalist poster',
        },
      ]),
    )
    expect(
      await store.findDiscard({
        contentHashes: ['hash-image'],
        sourceUrl: null,
      }),
    ).toMatchObject({ title: 'Warm brutalist poster' })
    const post = await store.findDiscard({
      contentHashes: [],
      sourceUrl: 'https://www.example.com/post',
    })
    expect(await store.forget(post?.id ?? 0)).toBe(true)
    expect(await store.forget(post?.id ?? 0)).toBe(false)
    expect((await store.discards()).count).toBe(1)
  })

  it('never lets an item and a discard entry share a source', async () => {
    const sourceUrl = 'https://example.com/post'
    const item = await add({ sourceUrl, status: 'inbox', type: 'link' })
    await store.discard([item.id])
    expect(await store.find({ contentHashes: [], sourceUrl })).toBeNull()
    expect(
      await store.findDiscard({ contentHashes: [], sourceUrl }),
    ).not.toBeNull()
    await add({ sourceUrl, type: 'link' })
    expect(await store.find({ contentHashes: [], sourceUrl })).not.toBeNull()
    expect(await store.findDiscard({ contentHashes: [], sourceUrl })).toBeNull()
  })

  it('keeps the file of an item published while discard runs', async () => {
    const item = await add({
      contentHash: 'hash',
      sourceUrl: 'https://example.com/post',
      status: 'inbox',
      type: 'image',
    })
    const batch = test.db.batch.bind(test.db)
    // The item is published after discard reads it and before its batch.
    vi.spyOn(test.db, 'batch').mockImplementationOnce(async statements => {
      await store.setStatus([item.id], 'published')
      return batch(statements)
    })
    expect(await store.discard([item.id])).toBe(0)
    expect(await store.get(item.id)).toMatchObject({ status: 'published' })
    expect((await store.discards()).count).toBe(0)
    expect(test.bucket.delete).not.toHaveBeenCalled()
    expect([...test.bucket.objects.keys()]).toEqual([keyOf(item)])
  })

  it('keeps rows and files when the batch fails', async () => {
    const item = await add({
      contentHash: 'hash',
      status: 'inbox',
      type: 'image',
    })
    vi.spyOn(test.db, 'batch').mockRejectedValue(new Error('D1 unavailable'))
    await expect(store.discard([item.id])).rejects.toThrow('D1 unavailable')
    await expect(store.remove([item.id])).rejects.toThrow('D1 unavailable')
    vi.restoreAllMocks()
    expect(test.bucket.delete).not.toHaveBeenCalled()
    expect(test.bucket.objects.size).toBe(1)
    expect(await store.count('inbox')).toBe(1)
    expect((await store.discards()).count).toBe(0)
    expect(await store.discard([item.id])).toBe(1)
    expect(test.bucket.objects.size).toBe(0)
  })

  it('handles a full selection within the D1 parameter cap', async () => {
    const items: OwnerItem[] = []
    for (let i = 0; i < 100; i += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: sequential fixtures
      const item = await add({
        sourceUrl: `https://example.com/${i}`,
        status: 'inbox',
        tags: [`tag-${i}`],
        type: i % 2 ? 'image' : 'link',
      })
      items.push(item)
    }
    const all = ids(items)
    expect(await store.setStatus(all.slice(0, 50), 'published')).toBe(50)
    expect(await store.discard(all)).toBe(50)
    expect(await store.remove(all)).toBe(50)
    expect((await store.discards()).count).toBe(50)
    expect(count('tags')).toBe(0)
  })
})
