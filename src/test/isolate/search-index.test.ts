import { expect, it } from 'vitest'
import { ownerItems } from '@/lib/items/store'
import { startColdIsolate } from '@/test/isolate/start'
import { addItem, fakeBucket } from '@/test/items'

/** Enough for one scan to stand out from the index's own upkeep. */
const MORE_ITEMS = 300

// Runs on D1 because only it counts the rows that triggers read.
it('no write to an item reads the whole search index', async () => {
  await using isolate = await startColdIsolate({ newDatabase: true })
  const { db } = isolate
  let read = 0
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
    prepare: sql => db.prepare(sql),
    withSession: constraint => db.withSession(constraint),
  }
  const store = ownerItems({ bucket: fakeBucket(), db: counted })
  /** How many rows the batches of `write` read. */
  async function rowsRead(write: () => Promise<unknown>) {
    read = 0
    await write()
    return read
  }
  const addTagged = () => addItem(store, { tags: ['a', 'b', 'c'] })
  async function costs() {
    const { id } = await addItem(store, { tags: ['a'], title: 'Before' })
    return {
      edit: await rowsRead(() => store.update(id, { title: 'After' })),
      remove: await rowsRead(() => store.remove([id])),
      save: await rowsRead(addTagged),
    }
  }

  await addTagged()
  const few = await costs()
  expect(few.edit).toBeGreaterThan(0)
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
  for (const write of ['edit', 'remove', 'save'] as const) {
    expect(many[write] - few[write], write).toBeLessThan(MORE_ITEMS)
  }
}, 30_000)
