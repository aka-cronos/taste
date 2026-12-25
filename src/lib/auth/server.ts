import { env } from 'cloudflare:workers'
import { betterAuth } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { createAuthOptions } from '@/lib/auth/options'
import { createSchemaGate } from '@/lib/auth/schema-gate'

/**
 * Better Auth for one request. Never keep it for another: it starts its setup
 * when built and holds pending promises, which on Workers die with the request
 * that created them. With `request`, Previews and local development bind OAuth
 * and MCP to its validated origin.
 */
export function getAuth(request?: Request) {
  return betterAuth(createAuthOptions(env, request))
}

/**
 * Creates or updates the Better Auth tables in D1. Runs until it succeeds once
 * per isolate; the schema check is a couple of batched PRAGMA queries when
 * nothing changed.
 */
export const ensureAuthSchema = createSchemaGate(async () => {
  const { runMigrations } = await getMigrations(createAuthOptions(env))
  await runMigrations()
})
