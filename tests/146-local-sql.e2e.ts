import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { inboxWriterTest } from './support/inbox'
import { executeLocalSql } from './support/local-sql'
import { callTool, mcpAccessToken } from './support/mcp'

/** A title prefix whose items are deleted afterwards, pass or fail. */
const localSqlTest = inboxWriterTest.extend<{ prefix: string }>({
  prefix: async ({ app }, use) => {
    const prefix = `sql${randomUUID().replaceAll('-', '')}`
    try {
      await use(prefix)
    } finally {
      await executeLocalSql(
        app,
        `DELETE FROM items WHERE title GLOB '${prefix}-*';`,
      )
    }
  },
})

/**
 * Inserts a note while counting to ten million, so the statement holds the
 * database's write lock for hundreds of milliseconds.
 */
const slowInsert = (title: string) =>
  `INSERT INTO items (id, type, title, note, origin, status, created_at, updated_at, published_at)
   SELECT '${title}', 'note', '${title}', (
     WITH RECURSIVE counter(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM counter WHERE n < 10000000)
     SELECT max(n) FROM counter
   ), 'manual', 'published', 1, 1, 1;`

describe('local SQL fixtures (#146)', { session: 'owner' }, () => {
  localSqlTest(
    'A fixture write and the items the app saves meanwhile all succeed',
    async ({ app, browser, prefix, screen }) => {
      const token = await mcpAccessToken({ app, browser, screen })
      const fixture = `${prefix}-fixture`

      // Saves one item after another until the fixture write settles, so at
      // least one save overlaps it whichever of the two gets there first.
      let writing = true
      const write = executeLocalSql(app, slowInsert(fixture)).finally(() => {
        writing = false
      })
      const saved: string[] = []
      const failures: string[] = []
      const saveWhileWriting = async () => {
        while (writing) {
          const title = `${prefix}-saved-${saved.length + failures.length}`
          // biome-ignore lint/performance/noAwaitInLoops: Each save starts after the previous one to span the whole fixture write.
          const { body, status } = await callTool(app, token, 'save_item', {
            description: 'Saved while a fixture writes.',
            note: title,
            title,
            type: 'note',
          })
          if (status === 200 && body.result && !body.result.isError) {
            saved.push(title)
          } else {
            failures.push(JSON.stringify(body))
          }
        }
      }
      await Promise.all([write, saveWhileWriting()])

      expect(failures).toEqual([])
      expect(saved.length).toBeGreaterThan(0)
      const rows = await executeLocalSql(
        app,
        `SELECT title FROM items WHERE title GLOB '${prefix}-*';`,
      )
      expect(rows.map(row => String(row.title)).sort()).toEqual(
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
