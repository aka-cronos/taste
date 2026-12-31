import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CollectionSort } from '@/lib/collections/model'
import { ownerCollections } from '@/lib/collections/store'
import { publicItems } from '@/lib/items/store'
import { addItem, createTestStore, mp4Clip, pngImage } from '@/test/items'

let test: ReturnType<typeof createTestStore>
let collections: ReturnType<typeof ownerCollections>

beforeEach(() => {
  test = createTestStore()
  collections = ownerCollections(test.db)
})
afterEach(() => {
  vi.restoreAllMocks()
})

const create = async (name: string, description = '') =>
  (await collections.create({ description, name })).id

async function put(collectionId: string, itemId: string, at = 1000) {
  const now = vi.spyOn(Date, 'now').mockReturnValue(at)
  await collections.setMembership({ collectionId, itemId, member: true })
  now.mockRestore()
}

const addedAt = () =>
  test.sqlite
    .prepare('SELECT added_at FROM collection_items')
    .all()
    .map(row => row.added_at)

/** Every member's id, read one item per page. */
async function pageThrough(id: string, sort?: CollectionSort) {
  const ids: string[] = []
  let cursor: string | undefined
  do {
    // biome-ignore lint/performance/noAwaitInLoops: each page needs the last cursor
    const page = await collections.items(id, { cursor, limit: 1, sort })
    ids.push(...page.items.map(item => item.id))
    cursor = page.nextCursor ?? undefined
  } while (cursor && ids.length < 50)
  return ids
}

describe('collections', () => {
  it('are created, renamed, described and deleted under a stable id', async () => {
    const id = await create('Posters')
    expect(await collections.get(id)).toEqual({
      count: 0,
      cover: null,
      description: '',
      id,
      name: 'Posters',
      tags: [],
    })
    expect(
      await collections.update(id, { description: 'Swiss', name: 'Prints' }),
    ).toBe(true)
    expect(await collections.list()).toMatchObject([
      { description: 'Swiss', id, name: 'Prints' },
    ])
    expect(await collections.remove(id)).toBe(true)
    expect(await collections.get(id)).toBeNull()
    expect(await collections.remove(id)).toBe(false)
    expect(
      await collections.update(id, { description: '', name: 'Gone' }),
    ).toBe(false)
  })

  it('are listed by name, ignoring case and accents', async () => {
    await create('Zines')
    await create('Ábaco')
    await create('posters')
    expect((await collections.list()).map(({ name }) => name)).toEqual([
      'Ábaco',
      'posters',
      'Zines',
    ])
  })

  it('cannot be stored without a name', async () => {
    await expect(create('  ')).rejects.toThrow()
  })
})

describe('membership', () => {
  it('puts one item in several collections and keeps the time of the first add', async () => {
    const [one, two] = [await create('One'), await create('Two')]
    const item = await addItem(test.store, { status: 'inbox', tags: ['kept'] })
    await put(one, item.id, 1000)
    await put(one, item.id, 2000)
    expect(addedAt()).toEqual([1000])
    await put(two, item.id, 3000)
    expect(await collections.forItem(item.id)).toEqual([
      { id: one, member: true, name: 'One' },
      { id: two, member: true, name: 'Two' },
    ])
    await collections.setMembership({
      collectionId: one,
      itemId: item.id,
      member: false,
    })
    expect(await collections.forItem(item.id)).toMatchObject([
      { id: one, member: false },
      { id: two, member: true },
    ])
    expect(await test.store.get(item.id)).toEqual(item)
  })

  it('rejects an unknown collection or item', async () => {
    const id = await create('One')
    const item = await addItem(test.store)
    await expect(put('missing', item.id)).rejects.toThrow()
    await expect(put(id, 'missing')).rejects.toThrow()
    expect(addedAt()).toEqual([])
  })

  it('goes away with the collection, keeping the items and their tags', async () => {
    const [one, two] = [await create('One'), await create('Two')]
    const item = await addItem(test.store, { tags: ['kept'] })
    await put(one, item.id, 1000)
    await put(two, item.id, 2000)
    await collections.remove(one)
    expect(addedAt()).toEqual([2000])
    expect(await test.store.get(item.id)).toEqual(item)
    expect(await test.store.tags()).toEqual([{ count: 1, name: 'kept' }])
  })

  it.each(['remove', 'discard'] as const)(
    'goes away when the item store runs %s on the item',
    async action => {
      const id = await create('One')
      const item = await addItem(test.store, { status: 'inbox' })
      await put(id, item.id)
      expect(await test.store[action]([item.id])).toBe(1)
      expect(addedAt()).toEqual([])
      expect(await collections.get(id)).toMatchObject({ count: 0 })
    },
  )
})

describe('the cover', () => {
  it('is the image added last, and none without images', async () => {
    const id = await create('One')
    const note = await addItem(test.store)
    const first = await addItem(test.store, { type: 'image' })
    const last = await addItem(test.store, { status: 'inbox', type: 'image' })
    await put(id, note.id, 9000)
    expect((await collections.list())[0]?.cover).toBeNull()
    await put(id, last.id, 3000)
    await put(id, first.id, 2000)
    expect((await collections.list())[0]).toMatchObject({
      count: 3,
      cover: last.image,
    })
    await test.store.remove([last.id])
    expect((await collections.get(id))?.cover).toEqual(first.image)
  })

  it('skips videos', async () => {
    const id = await create('One')
    const image = await addItem(test.store, { type: 'image' })
    const clip = await addItem(test.store, { image: mp4Clip(), type: 'image' })
    await put(id, image.id, 1000)
    await put(id, clip.id, 2000)
    expect((await collections.list())[0]?.cover).toEqual(image.image)
  })

  it('is the first image of the last id among items added together', async () => {
    const id = await create('One')
    const media = [
      { ...mp4Clip(), contentHash: 'clip' },
      { ...pngImage(1), contentHash: 'one' },
      { ...pngImage(2), contentHash: 'two' },
    ]
    const tied = [
      await addItem(test.store, { type: 'image' }),
      await addItem(test.store, { media, type: 'image' }),
      await addItem(test.store, { type: 'image' }),
    ].sort((a, b) => (a.id < b.id ? 1 : -1))
    for (const item of tied) {
      // biome-ignore lint/performance/noAwaitInLoops: one item at a time
      await put(id, item.id, 1000)
    }
    for (const { image, id: itemId } of tied) {
      // biome-ignore lint/performance/noAwaitInLoops: each removal uncovers the next
      expect((await collections.get(id))?.cover).toEqual(image)
      expect((await collections.list())[0]?.cover).toEqual(image)
      await test.store.remove([itemId])
    }
    expect((await collections.get(id))?.cover).toBeNull()
  })
})

it('covers a collection with the preview of its image', async () => {
  const id = await create('One')
  const { id: itemId } = await addItem(test.store, { type: 'image' })
  await test.store.addVariants(`items/${itemId}`, {
    originalBytes: 9,
    preview: new Uint8Array([1]),
  })
  await put(id, itemId)
  const item = await test.store.get(itemId)
  expect(item?.image?.previewUrl).toBeDefined()
  expect((await collections.list())[0]?.cover).toEqual(item?.image)
})

describe('the items of a collection', () => {
  it('match text, every tag and type, and offer only member tags', async () => {
    const id = await create('One')
    const [match, other, outside] = [
      await addItem(test.store, { note: 'Cerulean', tags: ['a', 'b'] }),
      await addItem(test.store, { note: 'Cerulean', tags: ['a'] }),
      await addItem(test.store, { note: 'Cerulean', tags: ['a', 'b', 'c'] }),
    ]
    await put(id, match.id)
    await put(id, other.id)
    const found = await collections.items(id, {
      q: 'cerulean',
      tags: ['a', 'b'],
      type: 'note',
    })
    expect(found.items).toEqual([match])
    expect((await collections.items(id, { type: 'image' })).items).toEqual([])
    expect((await collections.get(id))?.tags).toEqual(['a', 'b'])
    expect(await collections.items(outside.id)).toEqual({
      items: [],
      nextCursor: null,
    })
  })

  it('page by time added, newest first by default, with stable ties', async () => {
    const id = await create('One')
    const ids: string[] = []
    for (const at of [1000, 2000, 2000, 2000, 3000]) {
      // biome-ignore lint/performance/noAwaitInLoops: items are added in order
      const item = await addItem(test.store)
      await put(id, item.id, at)
      ids.push(item.id)
    }
    const oldest = [ids[0], ...ids.slice(1, 4).sort(), ids[4]]
    expect(await pageThrough(id, 'oldest')).toEqual(oldest)
    expect(await pageThrough(id)).toEqual([...oldest].reverse())
  })

  it('page by title without case or accents, untitled last both ways', async () => {
    const id = await create('One')
    const titles = new Map<string, string | null>()
    const long = `m. ${'x'.repeat(5000)}`
    for (const title of [
      'zeta',
      null,
      'Ágora',
      'beta 1.5',
      'BETA 1.5',
      'azul',
      long,
      null,
      'Éter',
      '   ',
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: one item per title
      const item = await addItem(test.store, { title })
      await put(id, item.id)
      titles.set(item.id, title?.trim() || null)
    }
    const sorted = ['Ágora', 'azul', 'beta 1.5', 'beta 1.5', 'Éter', long]
    const read = async (sort: CollectionSort) => {
      const ids = await pageThrough(id, sort)
      expect(new Set(ids).size).toBe(titles.size)
      expect(ids).toHaveLength(titles.size)
      return ids.map(item => {
        const title = titles.get(item) ?? null
        return title === 'BETA 1.5' ? 'beta 1.5' : title
      })
    }
    const untitled = [null, null, null]
    expect(await read('title-asc')).toEqual([...sorted, 'zeta', ...untitled])
    expect(await read('title-desc')).toEqual([
      'zeta',
      ...[...sorted].reverse(),
      ...untitled,
    ])
  })

  describe('with titles that share a long start', () => {
    const start = 'Á'.repeat(150)

    /** Members titled in the reverse of their id order: A has the last id. */
    async function addTitled(suffixes: string[], shared = start) {
      const id = await create('One')
      const ids: string[] = []
      for (const _ of suffixes) {
        // biome-ignore lint/performance/noAwaitInLoops: one item per title
        const item = await addItem(test.store)
        await put(id, item.id)
        ids.push(item.id)
      }
      ids.sort().reverse()
      for (const [index, suffix] of suffixes.entries()) {
        // biome-ignore lint/performance/noAwaitInLoops: one item per title
        await test.store.update(ids[index] ?? '', { title: shared + suffix })
      }
      return { id, ids }
    }

    it('page by the whole title in both directions', async () => {
      const { id, ids } = await addTitled(['A', 'b', 'Z'])
      expect(await pageThrough(id, 'title-asc')).toEqual(ids)
      expect(await pageThrough(id, 'title-desc')).toEqual([...ids].reverse())
    })

    it('page equal titles by id', async () => {
      const { id, ids } = await addTitled(['same', 'same', 'SAME'])
      expect(await pageThrough(id, 'title-desc')).toEqual(ids)
      expect(await pageThrough(id, 'title-asc')).toEqual([...ids].reverse())
    })

    it('keep the cursor short', async () => {
      const long = '😀'.repeat(5000)
      const { id, ids } = await addTitled([`${long}a`, `${long}b`])
      for (const sort of ['title-asc', 'title-desc'] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: one read per order
        const { nextCursor } = await collections.items(id, { limit: 1, sort })
        expect(nextCursor?.length).toBeLessThan(250)
      }
      expect(await pageThrough(id, 'title-asc')).toEqual(ids)
    })

    it.each(['title-asc', 'title-desc'] as const)(
      'skip nothing in %s when the last item read is gone or renamed',
      async sort => {
        const { id, ids } = await addTitled(['A', 'b', 'Z'])
        const order = sort === 'title-asc' ? ids : [...ids].reverse()
        const [first = '', ...rest] = order
        const page = await collections.items(id, { limit: 1, sort })
        const next = async () =>
          (
            await collections.items(id, {
              cursor: page.nextCursor ?? '',
              sort,
            })
          ).items.map(item => item.id)

        // Leaving the collection keeps the exact place.
        await collections.setMembership({
          collectionId: id,
          itemId: first,
          member: false,
        })
        expect(await next()).toEqual(rest)
        await test.store.update(first, { title: 'moved' })
        expect(await next()).toEqual(rest)
        await test.store.remove([first])
        expect(await next()).toEqual(rest)
      },
    )

    it.each([
      ['title-asc', 'e'],
      ['title-desc', 'c'],
    ] as const)(
      'skip nothing in %s when the last item read is renamed past the next one',
      async (sort, renamed) => {
        const { id, ids } = await addTitled(['b', 'd', 'f'])
        const order = sort === 'title-asc' ? ids : [...ids].reverse()
        const [first = '', second, third] = order
        const page = await collections.items(id, { limit: 1, sort })
        const next = async () =>
          (
            await collections.items(id, {
              cursor: page.nextCursor ?? '',
              sort,
            })
          ).items.map(item => item.id)
        expect(await next()).toEqual([second, third])

        // The new title keeps the part that the cursor carries.
        await test.store.update(first, { title: start + renamed })
        expect(await next()).toEqual([second, first, third])
      },
    )

    it('skip nothing in title-desc when the next characters are the highest', async () => {
      // With the digit that sorts untitled items last, it fills the cursor.
      const shared = 'x'.repeat(99)
      const highest = '\u{10FFFF}'
      const { id, ids } = await addTitled(
        ['a', `${highest}a`, `${highest}z`],
        shared,
      )
      const [last = '', second, third] = [...ids].reverse()
      const above = await addItem(test.store, { title: 'y' })
      await put(id, above.id)
      const sort = 'title-desc'
      const page = await collections.items(id, { limit: 2, sort })
      expect(page.items.map(item => item.id)).toEqual([above.id, last])
      expect(page.nextCursor?.startsWith(`1${shared}.`)).toBe(true)

      await test.store.remove([last])
      const { items } = await collections.items(id, {
        cursor: page.nextCursor ?? '',
        sort,
      })
      expect(items.map(item => item.id)).toEqual([second, third])
    })
  })

  it('starts over on a cursor it cannot read', async () => {
    const id = await create('One')
    const item = await addItem(test.store)
    await put(id, item.id)
    expect(
      (await collections.items(id, { cursor: 'nonsense' })).items,
    ).toHaveLength(1)
  })
})

it('leaves what visitors read unchanged', async () => {
  const id = await create('Secret')
  const item = await addItem(test.store, { type: 'image' })
  const hidden = await addItem(test.store, { status: 'inbox', type: 'image' })
  const visitor = publicItems(test.db)
  const read = async () => ({
    item: await visitor.get(item.id),
    list: await visitor.list(),
    media: await visitor.mediaVisibility(`items/${hidden.id}`),
    tags: await visitor.tags(),
  })
  const before = await read()
  await put(id, item.id)
  await put(id, hidden.id)
  expect(await read()).toEqual(before)
  expect(before.media).toBe('private')
})
