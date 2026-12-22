import type { WebApp } from '@e2e-dev/web'
import { z } from 'zod'

/**
 * The D1 endpoint of Cloudflare's Local Explorer, which the Vite plugin
 * serves beside the app in `vite dev` and never puts in a build. Without a
 * `database_id` in `wrangler.jsonc`, the binding's name identifies the
 * database.
 */
const D1_QUERY_PATH = '/cdn-cgi/local/explorer/api/d1/database/DB/raw'

const queryResponse = z.union([
  z.object({
    result: z.array(
      z.object({
        results: z.object({
          columns: z.array(z.string()),
          rows: z.array(z.array(z.unknown())),
        }),
      }),
    ),
    success: z.literal(true),
  }),
  z.object({
    errors: z.array(z.object({ message: z.string() })),
    success: z.literal(false),
  }),
])

/**
 * Runs SQL against the running app's local D1 database, for state the app
 * cannot create itself. The dev server executes it, so the database keeps a
 * single writer: a second process writing the file fails with `SQLITE_BUSY`,
 * or makes the app's own writes fail (#146). The SQL is run as given:
 * interpolate only values the test generates. Returns the rows of the first
 * statement.
 */
export const executeLocalSql = async (app: WebApp, sql: string) => {
  const response = await fetch(new URL(D1_QUERY_PATH, app.baseUrl), {
    body: JSON.stringify({ sql }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  })
  const text = await response.text()
  if (!response.headers.get('content-type')?.includes('json')) {
    throw new Error(
      `Local SQL needs the app to run with \`vite dev\`; ${response.url} answered ${response.status}: ${text.slice(0, 200)}`,
    )
  }
  const body = queryResponse.parse(JSON.parse(text))
  if (!body.success) {
    const messages = body.errors.map(({ message }) => message).join('; ')
    throw new Error(`Local SQL failed: ${messages}\n${sql}`)
  }
  const [first] = body.result
  return (first?.results.rows ?? []).map(
    (row): Record<string, unknown> =>
      Object.fromEntries(
        row.map((value, index) => [first?.results.columns[index], value]),
      ),
  )
}
