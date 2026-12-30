import '@tanstack/react-start/server-only'
import type { BetterAuthOptions } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'

/**
 * Brings the Better Auth tables up to date in one transaction. Better Auth's
 * own `runMigrations` sends each statement on its own, so requests that race on
 * a new database see each other's half-made schema and fail again and again.
 */
export async function migrateAuthSchema(
  options: BetterAuthOptions & { database: D1Database },
) {
  const { compileMigrations } = await getMigrations(options)
  // One string: the statements joined with `;\n\n`, and a last `;`.
  const statements = (await compileMigrations())
    .slice(0, -1)
    .split(';\n\n')
    .filter(Boolean)
  if (statements.length > 0) {
    await options.database.batch(
      statements.map(sql => options.database.prepare(sql)),
    )
  }
}

/**
 * Runs `migrate` on each call until one run succeeds, then never again.
 *
 * Workers cancel a request's I/O when that request ends, so a pending promise
 * shared across requests may never settle and would hang every later request
 * in the isolate. Each caller therefore awaits only the run it started.
 */
export function createSchemaGate(migrate: () => Promise<void>) {
  let ready = false
  return async () => {
    if (ready) {
      return
    }
    try {
      await migrate()
    } catch {
      // A concurrent run may have created the tables first. It made all of them
      // at once, so a second run finds nothing left to do.
      await migrate()
    }
    ready = true
  }
}
