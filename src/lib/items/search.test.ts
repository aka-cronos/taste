// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest'
import type { OwnerItem } from '@/lib/items/model'
import type { ItemListInput } from '@/lib/items/read'
import {
  galleryFiltersSchema,
  normalizeGalleryFilters,
} from '@/lib/items/search'
import type { OwnerItems } from '@/lib/items/store'
import { publicItems } from '@/lib/items/store'
import type { ItemFixture } from '@/test/items'
import { addItem, createTestStore } from '@/test/items'

let db: D1Database
let store: OwnerItems
beforeEach(() => {
  ;({ db, store } = createTestStore())
})

const add = (fixture: ItemFixture) => addItem(store, fixture)
const ids = async (filters: ItemListInput) =>
  (await publicItems(db).list(filters)).items.map(item => item.id)
const idsOf = (...items: OwnerItem[]) => items.map(item => item.id)

describe('gallery search', () => {
  it.each(['title', 'description', 'note', 'tags'] as const)(
    'searches %s through FTS5',
    async field => {
      const match = await add({
        [field]: field === 'tags' ? ['Cerámica'] : 'Cerámica',
      })
      await add({})
      await add({ status: 'inbox', title: 'ceramica' })
      expect(await ids({ q: 'CERAMICA' })).toEqual(idsOf(match))
    },
  )

  it('requires every word, even across different fields', async () => {
    const both = await add({ tags: ['poster'], title: 'warm' })
    await add({ title: 'warm' })
    expect(await ids({ q: 'warm poster' })).toEqual(idsOf(both))
  })

  it('combines text, all selected tags and type, preserving filters across pages', async () => {
    const matches: OwnerItem[] = []
    for (const createdAt of [1, 2, 3]) {
      // biome-ignore lint/performance/noAwaitInLoops: items need distinct times
      const match = await add({
        createdAt,
        tags: ['Poster', 'red'],
        title: 'warm',
        type: 'image',
      })
      matches.push(match)
    }
    await add({ tags: ['poster', 'red'], title: 'warm' })
    await add({ tags: ['poster'], title: 'warm', type: 'image' })
    await add({ tags: ['poster', 'red'], type: 'image' })
    const filters = {
      limit: 2,
      q: 'warm',
      tags: [' POSTER ', 'red', 'poster'],
      type: 'image' as const,
    }
    const [a, b, c] = matches as [OwnerItem, OwnerItem, OwnerItem]
    const first = await publicItems(db).list(filters)
    expect(first.items.map(item => item.id)).toEqual(idsOf(c, b))
    const second = await publicItems(db).list({
      ...filters,
      cursor: first.nextCursor ?? undefined,
    })
    expect(second.items.map(item => item.id)).toEqual(idsOf(a))
    expect(second.nextCursor).toBeNull()
    expect(await ids({ tags: ['missing'] })).toEqual([])
  })

  it('filters by many tags in one statement within the D1 parameter cap', async () => {
    const tags = Array.from({ length: 120 }, (_, i) => `tag-${i}`)
    const all = await add({ tags })
    await add({ tags: tags.slice(1) })
    expect(await ids({ tags })).toEqual(idsOf(all))
  })

  it('treats quotes, FTS operators and punctuation safely as plain input', async () => {
    const match = await add({ title: 'warm poster' })
    expect(await ids({ q: '"warm" (poster)*' })).toEqual(idsOf(match))
    expect(await ids({ q: 'warm OR missing' })).toEqual([])
    expect(await ids({ q: '" : * ---' })).toEqual([])
    expect(await ids({ q: "'; DROP TABLE items; --" })).toEqual([])
    expect(await ids({ q: '   ' })).toEqual(idsOf(match))
  })

  it('follows edits to text and tags', async () => {
    const item = await add({ title: 'before' })
    await store.update(item.id, { title: 'after' })
    expect(await ids({ q: 'before' })).toEqual([])
    expect(await ids({ q: 'after' })).toEqual(idsOf(item))
    await store.update(item.id, { tags: ['poster'] })
    expect(await ids({ q: 'poster' })).toEqual(idsOf(item))
    await store.update(item.id, { tags: ['print'] })
    expect(await ids({ q: 'poster' })).toEqual([])
    expect(await ids({ q: 'print' })).toEqual(idsOf(item))
    await store.update(item.id, { tags: [] })
    expect(await ids({ q: 'print' })).toEqual([])
  })
})

describe('normalizeGalleryFilters', () => {
  it('uses the same canonical filters for URLs and server input', () => {
    expect(
      normalizeGalleryFilters({
        q: ' warm ',
        tags: [' POSTER ', 'poster', '  Red   blue ', 5],
        type: 'image',
      }),
    ).toEqual({ q: 'warm', tags: ['poster', 'red blue'], type: 'image' })
    expect(normalizeGalleryFilters({ tags: 'Warm' })).toEqual({
      tags: ['warm'],
    })
    expect(
      normalizeGalleryFilters({ q: 1, tags: {}, type: 'invalid' }),
    ).toEqual({})
    expect(normalizeGalleryFilters(null)).toEqual({})
  })
})

describe('galleryFiltersSchema', () => {
  it.each([
    undefined,
    null,
    [],
    'invalid',
    { q: 42, tags: {}, type: 'video', unknown: 'ignored' },
    { q: '   ', tags: ['', '  ', null, 42], type: ['image'] },
  ])('drops malformed or empty filters from %j', input => {
    expect(galleryFiltersSchema.parse(input)).toEqual({})
  })

  it('preserves valid filters alongside invalid values and drops unknown keys', () => {
    expect(
      galleryFiltersSchema.parse({
        q: ' warm ',
        tags: [' ＷＡＲＭ ', null, 'warm', '', ' Poster '],
        type: 'invalid',
        unknown: 'ignored',
      }),
    ).toEqual({ q: 'warm', tags: ['poster', 'warm'] })
  })
})
