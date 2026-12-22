import { randomUUID } from 'node:crypto'
import { describe, test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { executeLocalSql } from './support/local-sql'
import { publishNote } from './support/publish-note'

/** A description prefix whose items are deleted afterwards, pass or fail. */
const localSqlTest = test.extend<{ prefix: string }>({
  prefix: async ({ app }, use) => {
    const prefix = `sql${randomUUID().replaceAll('-', '')}`
    try {
      await use(prefix)
    } finally {
      await executeLocalSql(
        app,
        `DELETE FROM items WHERE description GLOB '${prefix}-*';`,
      )
    }
  },
})

/**
 * Inserts a note while counting to twenty million, so the statement holds
 * the database's write lock for a second or more.
 */
const slowInsert = (label: string) =>
  `INSERT INTO items (id, type, description, note, origin, status, created_at, updated_at, published_at)
   SELECT '${label}', 'note', '${label}', (
     WITH RECURSIVE counter(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM counter WHERE n < 20000000)
     SELECT max(n) FROM counter
   ), 'manual', 'published', 1, 1, 1;`

describe('local SQL fixtures (#146)', { session: 'owner' }, () => {
  localSqlTest(
    'A fixture write and the items the app saves meanwhile all succeed',
    async ({ app, prefix, screen }) => {
      const fixture = `${prefix}-fixture`
      const saved: string[] = []
      const save = async (beforePublish?: () => void) => {
        const label = `${prefix}-saved-${saved.length}`
        await publishNote({ app, screen }, label, { beforePublish })
        saved.push(label)
      }

      // The first save is sent right after the fixture write. The app keeps
      // saving until the write settles, so a write that reaches the database
      // late still meets a save.
      let writing = true
      let write: Promise<unknown> = Promise.resolve()
      await save(() => {
        write = executeLocalSql(app, slowInsert(fixture)).finally(() => {
          writing = false
        })
        // Awaited below; until then a rejection must not end the process.
        write.catch(() => undefined)
      })
      while (writing) {
        // biome-ignore lint/performance/noAwaitInLoops: One browser saves one item at a time.
        await save()
      }
      await write

      const rows = await executeLocalSql(
        app,
        `SELECT description FROM items WHERE description GLOB '${prefix}-*';`,
      )
      expect(rows.map(row => String(row.description)).sort()).toEqual(
        [fixture, ...saved].sort(),
      )
    },
  )

  localSqlTest(
    'A failing statement rejects with its error',
    async ({ app }) => {
      const error = await executeLocalSql(app, 'SELECT missing_column;').catch(
        (reason: unknown) => reason,
      )
      expect(String(error)).toContain('no such column: missing_column')
    },
  )
})
