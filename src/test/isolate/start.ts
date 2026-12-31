import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { User } from 'better-auth'
import { betterAuth } from 'better-auth'
import { makeSignature } from 'better-auth/crypto'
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
  const worker = server.getWorker<{ BUCKET: R2Bucket; DB: D1Database }>('taste')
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
    /** The Worker's database, on D1's own engine. */
    db: DB,
    /** The `cookie` header of a new session of the owner. */
    ownerCookie: async () => {
      const auth = await betterAuth(authOptions).$context
      // Straight to the table: the owner gate only runs inside a request.
      const user = await auth.adapter.create<Record<string, unknown>, User>({
        data: {
          createdAt: new Date(),
          email: AUTH_ENV.OWNER_EMAIL,
          emailVerified: true,
          name: 'Owner',
          updatedAt: new Date(),
        },
        model: 'user',
      })
      const { token } = await auth.internalAdapter.createSession(user.id)
      const signature = await makeSignature(token, auth.secret)
      const value = encodeURIComponent(`${token}.${signature}`)
      return `${auth.authCookies.sessionToken.name}=${value}`
    },
    /** The names of the database's tables and indexes. */
    schema: async () => {
      const { results } = await DB.prepare(
        "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
      ).all<{ name: string }>()
      return results.map(({ name }) => name)
    },
    /** A complete answer, for tests that look past its status. */
    fetch: async (
      path: string,
      init?: {
        body?: string
        headers: Record<string, string>
        method?: string
      },
    ) => {
      const response = await server.fetch(path, init)
      return {
        body: await response.text(),
        headers: response.headers,
        status: response.status,
      }
    },
    /** Adds an item with one image straight to the database and the bucket. */
    addImage: async (id: string, itemStatus: 'inbox' | 'published') => {
      const { BUCKET } = await worker.getEnv()
      const key = `items/${id}`
      await BUCKET.put(key, 'image bytes', {
        httpMetadata: { contentType: 'image/png' },
      })
      await DB.prepare(`INSERT INTO items (id, type, description, origin,
        status, image_key, created_at, updated_at, published_at)
        VALUES (?1, 'image', '', 'manual', ?2, ?3, 1, 1, 1)`)
        .bind(id, itemStatus, key)
        .run()
      return `/media/${key}`
    },
    /** The status of a request's complete answer. */
    status,
  }
}
