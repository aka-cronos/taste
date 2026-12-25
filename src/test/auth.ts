import type { DatabaseSync } from 'node:sqlite'
import { betterAuth } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import type { AuthEnv } from '@/lib/auth/options'
import { createAuthOptions } from '@/lib/auth/options'
import { countRows, createTestD1 } from '@/test/d1'

let authSchemaSql: string[] | null = null

function schemaObjects(sqlite: DatabaseSync) {
  const entries = new Map<string, string>()
  for (const row of sqlite
    .prepare(
      "SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'",
    )
    .all()) {
    if (typeof row.name === 'string' && typeof row.sql === 'string') {
      entries.set(row.name, row.sql)
    }
  }
  return entries
}

export const TEST_OWNER = 'owner@example.com'

/** The env every auth test starts from; `createTestAuth({ env })` overrides it. */
export const TEST_AUTH_ENV = {
  BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters',
  BETTER_AUTH_URL: 'http://localhost:3000',
  GOOGLE_CLIENT_ID: 'test-client-id',
  GOOGLE_CLIENT_SECRET: 'test-client-secret',
  OWNER_EMAIL: TEST_OWNER,
} satisfies Omit<AuthEnv, 'DB'>

export interface TestAuthSetup {
  /** Turns Better Auth's origin and CSRF checks back on; it skips them under test. */
  checkOrigin?: boolean
  /** Merged over `TEST_AUTH_ENV`. */
  env?: Partial<Omit<AuthEnv, 'DB'>>
  /** The origin of the request the options are built for, as in production. */
  origin?: string
}

/**
 * The app's real Better Auth options (`createAuthOptions`) against an
 * in-memory database with this repo's and Better Auth's migrations applied.
 * Only what needs a Start request or Google changes:
 *
 * - the TanStack Start cookie plugin is dropped, so tests call the auth API
 *   and handler directly;
 * - the MCP resource row is seeded per database: the Worker remembers it for
 *   the whole process, which here serves many databases;
 * - Google's ID token signature check is skipped, so `googleIdToken` builds
 *   an unsigned token carrying the claims.
 */
export async function createTestAuth({
  env = {},
  origin,
  checkOrigin = false,
}: TestAuthSetup = {}) {
  const { db, sqlite } = createTestD1()
  const authEnv = { ...TEST_AUTH_ENV, ...env, DB: db } satisfies AuthEnv
  const base = createAuthOptions(
    authEnv,
    origin ? new Request(`${origin}/api/auth/get-session`) : undefined,
  )
  for (const plugin of base.plugins) {
    if (
      'options' in plugin &&
      plugin.options &&
      'resourceSeedScope' in plugin.options
    ) {
      plugin.options.resourceSeedScope = 'adapter'
    }
  }
  const options = {
    ...base,
    advanced: checkOrigin
      ? { ...base.advanced, disableCSRFCheck: false, disableOriginCheck: false }
      : base.advanced,
    database: sqlite,
    logger: { disabled: true },
    plugins: base.plugins.filter(
      plugin => plugin.id !== 'tanstack-start-cookies',
    ),
    socialProviders: {
      google: {
        ...base.socialProviders.google,
        verifyIdToken: async () => true,
      },
    },
  }
  if (authSchemaSql) {
    for (const statement of authSchemaSql) {
      sqlite.exec(statement)
    }
  } else {
    const before = schemaObjects(sqlite)
    const { runMigrations } = await getMigrations(options)
    await runMigrations()
    const statements: string[] = []
    for (const [name, sql] of schemaObjects(sqlite)) {
      if (!before.has(name)) {
        statements.push(sql)
      }
    }
    authSchemaSql = statements
  }

  /** Another auth instance over the same database, like a second Worker isolate. */
  const createAuth = () => betterAuth(options)
  const auth = createAuth()
  const signInWithGoogle = (email = TEST_OWNER, emailVerified = true) =>
    auth.api.signInSocial({
      asResponse: true,
      body: {
        idToken: { token: googleIdToken(email, emailVerified) },
        provider: 'google',
      },
    })
  const count = (table: string) => countRows(sqlite, table)

  return {
    auth,
    count,
    createAuth,
    db,
    env: authEnv,
    signInWithGoogle,
    sqlite,
  }
}

export type TestAuth = Awaited<ReturnType<typeof createTestAuth>>

/** An unsigned Google ID token; `createTestAuth` skips the signature check. */
export function googleIdToken(email: string, emailVerified = true) {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url')
  const claims = {
    email,
    email_verified: emailVerified,
    name: 'Someone',
    sub: `google-${email}`,
  }
  return `${part({ alg: 'none' })}.${part(claims)}.signature`
}

/** The `cookie` request header that sends back what a response set. */
export function cookieHeader(response: Response) {
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ')
}
