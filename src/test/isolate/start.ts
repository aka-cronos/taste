import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { getMigrations } from 'better-auth/db/migration'
import { createTestHarness, unstable_splitSqlQuery } from 'wrangler'
import { createAuthOptions } from '@/lib/auth/options'
import { TEST_AUTH_ENV } from '@/test/auth'
import { CANCEL_HEADER } from '@/test/isolate/cancel-header'

const ROOT = join(import.meta.dirname, '../../..')
const MIGRATIONS_DIR = join(ROOT, 'migrations')
const AUTH_ENV = {
  ...TEST_AUTH_ENV,
  BETTER_AUTH_URL: 'https://taste.example.com',
}

/** Builds the Worker into `dist/`, as `pnpm build` does for a deploy. */
export async function buildWorker() {
  const { NODE_ENV: _mode, VITEST: _vitest, ...env } = process.env
  await promisify(execFile)(
    process.execPath,
    [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build'],
    { cwd: ROOT, env },
  )
}

/**
 * The built app in a new workerd isolate that has served no request. As in
 * production, auth has a public origin and the database has all its tables.
 */
export async function startColdIsolate() {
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
  const { DB } = await server.getWorker<{ DB: D1Database }>('taste').getEnv()
  const statements = readdirSync(MIGRATIONS_DIR)
    .sort()
    .flatMap(file =>
      unstable_splitSqlQuery(readFileSync(join(MIGRATIONS_DIR, file), 'utf8')),
    )
  await DB.batch(statements.map(statement => DB.prepare(statement)))
  const auth = await getMigrations(createAuthOptions({ ...AUTH_ENV, DB }))
  await auth.runMigrations()

  const status = async (path: string, init?: { method: string }) => {
    const response = await server.fetch(path, init)
    await response.arrayBuffer()
    return response.status
  }
  return {
    [Symbol.asyncDispose]: () => server.close(),
    /** Starts a request and cancels it after some event-loop turns. */
    cancel: async (path: string, turns: number) => {
      const response = await server.fetch(path, {
        headers: { [CANCEL_HEADER]: String(turns) },
      })
      return response.text()
    },
    /** The status of a request's complete answer. */
    status,
  }
}
