import { expect, it } from 'vitest'
import { ownerCollections } from '@/lib/collections/store'
import { ownerItems, publicItems } from '@/lib/items/store'
import { startColdIsolate } from '@/test/isolate/start'
import { addItem, fakeBucket } from '@/test/items'

/** Enough for one scan to stand out from the index's own upkeep. */
const MORE_ITEMS = 300

/**
 * `db` with a count of the rows its lists and batches read. Only D1 counts
 * them, triggers included, so these tests run on it.
 */
function countReads(db: D1Database) {
  let read = 0
  const counting = (statement: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(statement, {
      get(target, name) {
        if (name === 'bind') {
          return (...values: unknown[]) => counting(target.bind(...values))
        }
        if (name === 'all') {
          return async () => {
            const result = await target.all()
            read += result.meta.rows_read
            return result
          }
        }
        return Reflect.get(target, name)
      },
    })
  const counted: D1Database = {
    batch: async <T>(statements: D1PreparedStatement[]) => {
      const results = await db.batch<T>(statements)
      for (const { meta } of results) {
        read += meta.rows_read
      }
      return results
    },
    dump: () => db.dump(),
    exec: sql => db.exec(sql),
    prepare: sql => counting(db.prepare(sql)),
    withSession: constraint => db.withSession(constraint),
  }
  /** How many rows `run` reads. */
  async function rowsRead(run: () => Promise<unknown>) {
    read = 0
    await run()
    return read
  }
  return { counted, rowsRead }
}

it('no write to an item reads the whole search index', async () => {
  await using isolate = await startColdIsolate({ newDatabase: true })
  const { db } = isolate
  const { counted, rowsRead } = countReads(db)
  const store = ownerItems({ bucket: fakeBucket(), db: counted })
  const addTagged = () => addItem(store, { tags: ['a', 'b', 'c'] })
  async function costs() {
    const { id } = await addItem(store, { tags: ['a'], title: 'Before' })
    return {
      edit: await rowsRead(() => store.update(id, { title: 'After' })),
      remove: await rowsRead(() => store.remove([id])),
      // The app has no way to rename a tag; the trigger covers it anyway.
      rename: await rowsRead(() =>
        counted.batch([
          db.prepare("UPDATE tags SET name = name || '!' WHERE id = 1"),
        ]),
      ),
      save: await rowsRead(addTagged),
    }
  }

  await addTagged()
  const few = await costs()
  expect(few.edit).toBeGreaterThan(0)
  expect(few.rename).toBeGreaterThan(0)
  expect(few.save).toBeLessThan(MORE_ITEMS)
  await db
    .prepare(`WITH RECURSIVE n (n) AS (
        SELECT 1 UNION ALL SELECT n + 1 FROM n WHERE n < ?
      )
      INSERT INTO items (id, type, title, origin, status, created_at, updated_at)
      SELECT 'more-' || n, 'note', 'More', 'agent', 'inbox', n, n FROM n`)
    .bind(MORE_ITEMS)
    .run()
  const many = await costs()
  for (const write of ['edit', 'remove', 'rename', 'save'] as const) {
    expect(many[write] - few[write], write).toBeLessThan(MORE_ITEMS)
  }
}, 30_000)

it('the next page of items with one date reads none of the earlier ones', async () => {
  await using isolate = await startColdIsolate({ newDatabase: true })
  const { db } = isolate
  await db.batch([
    db
      .prepare(`WITH RECURSIVE n (n) AS (
          SELECT 1 UNION ALL SELECT n + 1 FROM n WHERE n < ?
        )
        INSERT INTO items (id, type, origin, status, created_at, updated_at, published_at)
        SELECT 'tied-' || n, 'note', 'manual', 'published', 1, 1, 1 FROM n`)
      .bind(MORE_ITEMS),
    db.prepare(
      "INSERT INTO collections (id, name, created_at) VALUES ('all', 'All', 1)",
    ),
    db.prepare(`INSERT INTO collection_items (collection_id, item_id, added_at)
      SELECT 'all', id, 1 FROM items`),
  ])
  const { counted, rowsRead } = countReads(db)
  const visitor = publicItems(counted)
  const collections = ownerCollections(counted)
  const lists = {
    gallery: visitor.list,
    'newest first': (input: { cursor?: string; limit: number }) =>
      collections.items('all', { ...input, sort: 'newest' }),
    'oldest first': (input: { cursor?: string; limit: number }) =>
      collections.items('all', { ...input, sort: 'oldest' }),
  }
  const earlier = 100
  for (const [name, list] of Object.entries(lists)) {
    // biome-ignore lint/performance/noAwaitInLoops: the reads share one count
    const { nextCursor } = await list({ limit: earlier })
    const firstPage = await rowsRead(() => list({ limit: 5 }))
    const nextPage = await rowsRead(() =>
      list({ cursor: nextCursor ?? '', limit: 5 }),
    )
    expect(firstPage, name).toBeGreaterThan(0)
    expect(nextPage - firstPage, name).toBeLessThan(earlier / 2)
  }
}, 30_000)
