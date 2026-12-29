import { beforeEach, describe, expect, it, vi } from 'vitest'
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
const numbered = (name: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${name}${i + 1}`)

/** The FTS5 expression a search sends to the database. */
async function matchFor(q: string) {
  const values: unknown[] = []
  const prepare = db.prepare.bind(db)
  const spy = vi.spyOn(db, 'prepare').mockImplementation(sql => {
    const statement = prepare(sql)
    const bind = statement.bind.bind(statement)
    statement.bind = (...bound) => {
      values.push(...bound)
      return bind(...bound)
    }
    return statement
  })
  await publicItems(db).list({ q })
  spy.mockRestore()
  return values[0]
}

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
    const [a, b, c] = idsOf(...matches)
    const first = await publicItems(db).list(filters)
    expect(first.items.map(item => item.id)).toEqual([c, b])
    const second = await publicItems(db).list({
      ...filters,
      cursor: first.nextCursor ?? undefined,
    })
    expect(second.items.map(item => item.id)).toEqual([a])
    expect(second.nextCursor).toBeNull()
    expect(await ids({ tags: ['missing'] })).toEqual([])
  })

  it('filters by many tags in one statement within the D1 parameter cap', async () => {
    const tags = Array.from({ length: 120 }, (_, i) => `tag-${i}`)
    const all = await add({ tags })
    await add({ tags: tags.slice(1) })
    expect(await ids({ tags })).toEqual(idsOf(all))
  })

  it('searches each word once, whatever its case', async () => {
    expect(await matchFor('Warm poster WARM warm Poster')).toBe(
      '"Warm" AND "poster"',
    )
  })

  it('keeps apart words that FTS5 tells apart', async () => {
    expect(await matchFor('ａ a й и')).toBe('"ａ" AND "a" AND "й" AND "и"')
    // JavaScript lowercases the first to the second; FTS5 does not.
    await add({ title: 'Ა' })
    await add({ title: 'ა' })
    const both = await add({ title: 'Ა ა' })
    expect(await matchFor('Ა ა')).toBe('"Ა" AND "ა"')
    expect(await ids({ q: 'Ა ა' })).toEqual(idsOf(both))
  })

  it('searches once the words that FTS5 takes as the same', async () => {
    const upper = await add({ createdAt: 2, title: 'Σ' })
    const final = await add({ createdAt: 1, title: 'ς' })
    expect(await matchFor('Σ ς σ')).toBe('"Σ"')
    expect(await ids({ q: 'Σ ς' })).toEqual(idsOf(upper, final))
    expect(await matchFor('Café cafe CAFE\u0301')).toBe('"Café"')
    // They do not use up the limit either.
    const words = numbered('w', 19)
    expect(await matchFor(`Σ ς ${words.join(' ')}`)).toBe(
      ['Σ', ...words].map(word => `"${word}"`).join(' AND '),
    )
  })

  it('splits words at the marks where FTS5 does', async () => {
    expect(await matchFor('a\u0305'.repeat(100))).toBe('"a"')
    // One word to FTS5, whatever the mark: it leaves room for the others.
    const marks = Array.from(
      '\u0305\u030d\u030e\u0310\u0312\u0313\u0314\u0315\u0316\u0317' +
        '\u0318\u0319\u031a\u031c\u031d\u031e\u031f\u0320\u0321\u0322',
    )
    expect(marks).toHaveLength(20)
    await add({ title: 'alpha only' })
    const both = await add({ title: 'alpha target' })
    const q = `${marks.map(mark => `alpha${mark}`).join(' ')} target`
    expect(await matchFor(q)).toBe('"alpha" AND "target"')
    expect(await ids({ q })).toEqual(idsOf(both))
  })

  it('searches for no word where FTS5 finds none', async () => {
    const match = await add({ title: 'alpha' })
    // FTS5 skips the first mark inside a word and splits at the others.
    for (const q of ['\u0301', '\u0301 \u0300\u0301', '\u0305', '\u19b0']) {
      // biome-ignore lint/performance/noAwaitInLoops: one search at a time
      expect(await ids({ q })).toEqual([])
    }
    expect(await matchFor('\u0301 alpha \u0301')).toBe('"alpha"')
    expect(await ids({ q: '\u0301 alpha' })).toEqual(idsOf(match))
  })

  it('finds a word with a symbol that FTS5 does not split at', async () => {
    const match = await add({ title: 'hi🤔' })
    await add({ title: 'hi' })
    expect(await ids({ q: 'hi🤔' })).toEqual(idsOf(match))
  })

  it('searches the first 20 distinct words', async () => {
    const words = numbered('w', 21)
    const expected = words
      .slice(0, 20)
      .map(word => `"${word}"`)
      .join(' AND ')
    expect(await matchFor(words.join(' '))).toBe(expected)
    // Repeats do not use up the limit.
    expect(await matchFor(`w1 W1 ${words.join(' ')}`)).toBe(expected)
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

  it('cuts a search at 200 characters, without splitting one', () => {
    const q = 'a'.repeat(200)
    expect(galleryFiltersSchema.parse({ q })).toEqual({ q })
    expect(galleryFiltersSchema.parse({ q: `  ${q}b` })).toEqual({ q })
    const start = 'a'.repeat(199)
    expect(galleryFiltersSchema.parse({ q: `${start}🎨🎨` })).toEqual({
      q: `${start}🎨`,
    })
    expect(galleryFiltersSchema.parse({ q: `${start} b` })).toEqual({
      q: start,
    })
  })

  it('keeps the first 20 distinct tags and drops those over 100 characters', () => {
    const tags = numbered('tag-', 21)
    const kept = tags.slice(0, 20).sort()
    expect(galleryFiltersSchema.parse({ tags })).toEqual({ tags: kept })
    const longest = 'a'.repeat(100)
    expect(
      galleryFiltersSchema.parse({ tags: [`${longest}a`, longest] }),
    ).toEqual({ tags: [longest] })
    // Repeated, empty and dropped tags do not use up the limit.
    expect(
      galleryFiltersSchema.parse({
        tags: ['', `${longest}a`, 'TAG-1', ...tags],
      }),
    ).toEqual({ tags: kept })
  })

  it('changes nothing when it reads its own output again', () => {
    const once = galleryFiltersSchema.parse({
      q: `${'a'.repeat(199)} b`,
      tags: numbered('tag-', 21),
    })
    expect(galleryFiltersSchema.parse(once)).toEqual(once)
  })
})
