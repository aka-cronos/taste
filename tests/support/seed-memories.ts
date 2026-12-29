import type { WebApp } from '@e2e-dev/web'
import { executeLocalSql } from './local-sql'

/** A memory row to seed. Remove it with `removeMemories`. */
export interface SeedMemory {
  /** When it was created, updated and, if published, published. */
  at: number
  /** Starts with `<tag>-`, so `removeMemories` finds its evidence. */
  id: string
  origin: 'agent' | 'manual'
  status: 'inbox' | 'published'
  /** Starts with `<tag> `, so `removeMemories` finds it. */
  text: string
}

/** Inserts a memory straight into local D1. */
export const seedMemory = async (
  app: WebApp,
  { id, text, status, origin, at }: SeedMemory,
) => {
  // Only published memories have a publication date.
  const publishedAt = status === 'published' ? at : 'NULL'
  await executeLocalSql(
    app,
    `INSERT INTO memories
      (id, text, normalized_text, origin, status, created_at, updated_at, published_at)
      VALUES ('${id}', '${text}', '${text.toLowerCase()}', '${origin}',
      '${status}', ${at}, ${at}, ${publishedAt})`,
  )
}

/**
 * Removes every memory whose text starts with the tag, seeded or created
 * through the app, and its evidence.
 */
export const removeMemories = async (app: WebApp, tag: string) => {
  await executeLocalSql(
    app,
    `DELETE FROM memory_evidence WHERE memory_id GLOB '${tag}-*'
      OR memory_id IN (SELECT id FROM memories WHERE text GLOB '${tag} *')`,
  )
  await executeLocalSql(app, `DELETE FROM memories WHERE text GLOB '${tag} *'`)
}
