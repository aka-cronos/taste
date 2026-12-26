import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { getMigrations } from 'better-auth/db/migration'
import { createTestHarness } from 'wrangler'
import { createAuthOptions } from '@/lib/auth/options'
import { TEST_AUTH_ENV } from '@/test/auth'
import { CANCEL_HEADER } from '@/test/isolate/cancel-header'

export const ROOT = join(import.meta.dirname, '../../..')
const AUTH_ENV = {
  ...TEST_AUTH_ENV,
  BETTER_AUTH_URL: 'https://taste.example.com',
}

/**
 * Global setup: builds the Worker into `dist/` once for every test file, as
 * `pnpm build` does for a deploy.
 */
export async function setup() {
  if (
    process.env.ISOLATE_USE_EXISTING_DIST === '1' &&
    existsSync(join(ROOT, 'dist/server/wrangler.json'))
  ) {
    return
  }
  const { NODE_ENV: _mode, VITEST: _vitest, ...env } = process.env
  await promisify(execFile)(
    process.execPath,
    [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build'],
    { cwd: ROOT, env },
  )
}

/**
 * The built app in a new workerd isolate that has served no request. As in
 * production, auth has a public origin and the database has all its tables. With
 * `newDatabase`, it only has the repo's own, as right after a first deploy.
 */
export async function startColdIsolate({ newDatabase = false } = {}) {
  const server = createTestHarness({
    root: ROOT,
    workers: [
      { configPath: 'src/test/isolate/wrangler.jsonc' },
      {
        configPath: 'dist/server/wrangler.json',
        secrets: { ...AUTH_ENV, TEST_LOGIN_PASSWORD: '' },
      },
    ],
  })
  await server.listen()
  const worker = server.getWorker<{ DB: D1Database }>('taste')
  await worker.applyD1Migrations('DB')
  const { DB } = await worker.getEnv()
  const authOptions = createAuthOptions({ ...AUTH_ENV, DB })
  if (!newDatabase) {
    await (await getMigrations(authOptions)).runMigrations()
  }

  const status = async (
    path: string,
    init?: { headers?: Record<string, string>; method?: string },
  ) => {
    const response = await server.fetch(path, init)
    await response.arrayBuffer()
    return response.status
  }
  return {
    [Symbol.asyncDispose]: () => server.close(),
    /** Starts a request and cancels it after some event-loop turns. */
    cancel: async (
      path: string,
      turns: number,
      headers: Record<string, string>,
    ) => {
      const response = await server.fetch(path, {
        headers: { ...headers, [CANCEL_HEADER]: String(turns) },
      })
      return response.text()
    },
    /** The names of the database's tables and indexes. */
    schema: async () => {
      const { results } = await DB.prepare(
        "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
      ).all<{ name: string }>()
      return results.map(({ name }) => name)
    },
    /** The HTML of a page, as a visitor without cookies gets it. */
    html: async (path: string) => (await server.fetch(path)).text(),
    /** The status of a request's complete answer. */
    status,
  }
}
