import { beforeEach, describe, expect, it } from 'vitest'
import type { OwnerItem } from '@/lib/items/model'
import { countRows, migrationsAround } from '@/test/d1'
import { addItem, createTestStore } from '@/test/items'

type TestStore = ReturnType<typeof createTestStore>

let test: TestStore

beforeEach(() => {
  test = createTestStore()
})

const COLUMNS = 'title, description, note'
const TAGS = `(SELECT coalesce(group_concat(t.name, ' '), '')
  FROM item_tags it JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id)`

/** Checks that the index holds each item once, with its text and its tags. */
function expectIndexInSync({ sqlite }: TestStore) {
  const rows = (sql: string) => sqlite.prepare(sql).all()
  expect(
    rows(`SELECT item_id, ${COLUMNS}, tags FROM items_fts ORDER BY item_id`),
  ).toEqual(
    rows(`SELECT id AS item_id, ${COLUMNS}, ${TAGS} AS tags
      FROM items i ORDER BY id`),
  )
  // Throws when a word points at a row that does not have it.
  sqlite.exec("INSERT INTO items_fts (items_fts) VALUES ('integrity-check')")
}

const idsOf = (...items: OwnerItem[]) => items.map(item => item.id).sort()

async function found({ store }: TestStore, q: string) {
  return (await store.list({ q })).items.map(item => item.id).sort()
}

describe('the search index', () => {
  it('follows items as they are saved, edited, tagged and deleted', async () => {
    const poster = await addItem(test.store, {
      note: 'Belgrade',
      sourceUrl: 'https://example.com/poster',
      tags: ['swiss', 'print'],
      title: 'Poster',
    })
    const chair = await addItem(test.store, {
      status: 'inbox',
      tags: ['print'],
      title: 'Chair',
    })
    const plain = await addItem(test.store, { title: 'Plain' })
    expectIndexInSync(test)
    expect(await found(test, 'print')).toEqual(idsOf(poster, chair))

    await test.store.update(poster.id, { note: null, title: 'Placard' })
    expectIndexInSync(test)
    expect(await found(test, 'poster')).toEqual([])
    expect(await found(test, 'belgrade')).toEqual([])
    expect(await found(test, 'placard swiss')).toEqual([poster.id])

    await test.store.update(poster.id, { tags: ['print', 'warm'] })
    await test.store.update(plain.id, { tags: ['warm'] })
    expectIndexInSync(test)
    expect(await found(test, 'swiss')).toEqual([])
    expect(await found(test, 'warm')).toEqual(idsOf(poster, plain))

    // The same source again adds its tags to the item it already has.
    await addItem(test.store, {
      sourceUrl: 'https://example.com/poster',
      tags: ['merged'],
    })
    expectIndexInSync(test)
    expect(await found(test, 'merged placard')).toEqual([poster.id])

    await test.store.update(plain.id, { tags: [] })
    expectIndexInSync(test)
    expect(await found(test, 'warm')).toEqual([poster.id])

    expect(await test.store.remove([poster.id])).toBe(1)
    expectIndexInSync(test)
    expect(await found(test, 'print')).toEqual([chair.id])

    expect(await test.store.discard([chair.id])).toBe(1)
    expectIndexInSync(test)
    expect(await found(test, 'print')).toEqual([])
    expect(await found(test, 'plain')).toEqual([plain.id])
  })

  it('follows a renamed tag on every item that has it', async () => {
    const both = await addItem(test.store, { tags: ['print', 'warm'] })
    const one = await addItem(test.store, { tags: ['print'] })
    const other = await addItem(test.store, { tags: ['warm'] })
    test.sqlite.exec("UPDATE tags SET name = 'edition' WHERE name = 'print'")
    expectIndexInSync(test)
    expect(await found(test, 'print')).toEqual([])
    expect(await found(test, 'edition')).toEqual(idsOf(both, one))
    expect(await found(test, 'warm')).toEqual(idsOf(both, other))
  })

  it('takes several items in one statement', async () => {
    test.sqlite.exec(`
      INSERT INTO items (id, type, title, origin, status, created_at, updated_at)
      VALUES ('a', 'note', 'first', 'agent', 'inbox', 1, 1),
        ('b', 'note', 'second', 'agent', 'inbox', 1, 1),
        ('c', 'note', 'third', 'agent', 'inbox', 1, 1);
    `)
    expectIndexInSync(test)
    expect(await found(test, 'second')).toEqual(['b'])
    expect(await test.store.remove(['a', 'b'])).toBe(2)
    expectIndexInSync(test)
    expect(await found(test, 'third')).toEqual(['c'])
  })

  // `REPLACE` deletes the old row without running its delete trigger.
  it('forgets the old words of an item inserted over itself', async () => {
    const replace = (itemId: string, title: string) =>
      test.sqlite
        .prepare(`INSERT OR REPLACE INTO items
          (id, type, title, origin, status, created_at, updated_at, published_at)
          VALUES (?, 'note', ?, 'manual', 'published', 1, 1, 1)`)
        .run(itemId, title)
    const { id } = await addItem(test.store, {
      tags: ['swiss'],
      title: 'Poster',
    })
    replace(id, 'Placard')
    expectIndexInSync(test)
    expect(await found(test, 'poster')).toEqual([])
    expect(await found(test, 'swiss')).toEqual([])
    expect(await found(test, 'placard')).toEqual([id])

    await test.store.update(id, { tags: ['warm'], title: 'Print' })
    expectIndexInSync(test)
    expect(await found(test, 'placard')).toEqual([])
    expect(await found(test, 'print warm')).toEqual([id])

    replace(id, 'Again')
    await test.store.remove([id])
    expectIndexInSync(test)
    // The next item takes the row number the deleted one leaves free.
    const next = await addItem(test.store, { tags: ['warm'], title: 'Next' })
    replace(id, 'Back')
    expectIndexInSync(test)
    expect(await found(test, 'warm')).toEqual([next.id])
    expect(await found(test, 'back')).toEqual([id])
  })
})

describe('migration 0010', () => {
  const { before, from } = migrationsAround('0010')

  it('keeps the index of existing items and finds their rows from then on', async () => {
    const old = createTestStore(before)
    const poster = await addItem(old.store, {
      tags: ['print', 'swiss'],
      title: 'Poster',
    })
    const deleted = await addItem(old.store, { title: 'Deleted' })
    const plain = await addItem(old.store, { note: 'No tags', title: null })
    // Leaves a gap, so the index's row numbers are not those of `items`.
    await old.store.remove([deleted.id])
    old.sqlite.exec('VACUUM')
    const last = await addItem(old.store, { tags: ['print'] })
    const rows = () =>
      old.sqlite.prepare('SELECT rowid, * FROM items_fts ORDER BY rowid').all()
    const indexed = rows()
    old.sqlite.exec(from)
    expect(rows()).toEqual(indexed)
    expectIndexInSync(old)

    await old.store.update(plain.id, { tags: ['warm'], title: 'Plain' })
    await old.store.update(poster.id, { tags: ['swiss'] })
    old.sqlite.exec("UPDATE tags SET name = 'edition' WHERE name = 'print'")
    const added = await addItem(old.store, { tags: ['warm'] })
    expectIndexInSync(old)
    expect(await found(old, 'edition')).toEqual([last.id])
    expect(await found(old, 'warm')).toEqual(idsOf(plain, added))
    await old.store.remove(idsOf(poster, plain, last, added))
    expectIndexInSync(old)
    expect(countRows(old.sqlite, 'item_fts_ids')).toBe(0)
  })

  it('applies to an empty database', async () => {
    const empty = createTestStore(before)
    empty.sqlite.exec(from)
    const item = await addItem(empty.store, { title: 'First' })
    expectIndexInSync(empty)
    expect(await found(empty, 'first')).toEqual([item.id])
  })
})
