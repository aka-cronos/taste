import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { getMigrations } from 'better-auth/db/migration'
import { describe, expect, it } from 'vitest'
import { createAuthOptions } from '@/lib/auth/options'
import { createTestAuth, TEST_AUTH_ENV } from '@/test/auth'
import { countRows, createTestD1, D1_MAX_BOUND_PARAMETERS } from '@/test/d1'

const insertNote = (db: D1Database, id: string) =>
  db
    .prepare(
      `INSERT INTO items (id, type, description, origin, status, created_at, updated_at)
       VALUES (?, 'note', '', 'manual', 'inbox', 1, 1)`,
    )
    .bind(id)

describe('the test D1 adapter', () => {
  it('has exactly the schema and rows the migrations leave', () => {
    const migrated = new DatabaseSync(':memory:')
    const folder = join(import.meta.dirname, '../../migrations')
    for (const file of readdirSync(folder).sort()) {
      migrated.exec(readFileSync(join(folder, file), 'utf8'))
    }
    const contentOf = (sqlite: DatabaseSync) => {
      const objects = sqlite
        .prepare('SELECT type, name, sql FROM sqlite_master ORDER BY name')
        .all()
      const rows = objects
        .filter(({ type }) => type === 'table')
        .map(({ name }) => [name, countRows(sqlite, String(name))])
      return { objects, rows }
    }
    expect(contentOf(createTestD1().sqlite)).toEqual(contentOf(migrated))
  })

  it('runs a batch in order and returns rows and changes per statement', async () => {
    const { db } = createTestD1()
    const [inserted, selected] = await db.batch([
      insertNote(db, 'a'),
      db.prepare('SELECT id FROM items'),
      db.prepare('DELETE FROM items RETURNING id'),
    ])
    expect(inserted?.meta.changes).toBe(1)
    expect(selected?.results).toEqual([{ id: 'a' }])
  })

  it('rolls back a batch that fails midway', async () => {
    const { db, sqlite } = createTestD1()
    await expect(
      db.batch([
        insertNote(db, 'a'),
        db.prepare("INSERT INTO items (id) VALUES ('broken')"),
      ]),
    ).rejects.toThrow()
    expect(sqlite.prepare('SELECT count(*) AS n FROM items').get()).toEqual({
      n: 0,
    })
    await db.batch([insertNote(db, 'a')])
    expect(sqlite.prepare('SELECT count(*) AS n FROM items').get()).toEqual({
      n: 1,
    })
  })

  it('rejects a statement with more than 100 bound parameters', () => {
    const { db } = createTestD1()
    const sql = 'SELECT ?'
    const values = (count: number) => Array.from({ length: count }, (_, i) => i)
    expect(() =>
      db.prepare(sql).bind(...values(D1_MAX_BOUND_PARAMETERS)),
    ).not.toThrow()
    expect(() =>
      db.prepare(sql).bind(...values(D1_MAX_BOUND_PARAMETERS + 1)),
    ).toThrow('too many SQL variables')
  })

  it('caches Better Auth DDL with full isolation and exact schema parity', async () => {
    const first = await createTestAuth()
    await first.signInWithGoogle()
    expect(first.count('user')).toBe(1)

    const second = await createTestAuth()
    expect(second.count('user')).toBe(0)

    const fresh = createTestD1()
    const base = createAuthOptions({ ...TEST_AUTH_ENV, DB: fresh.db })
    const { runMigrations } = await getMigrations({
      ...base,
      database: fresh.sqlite,
      logger: { disabled: true },
      plugins: base.plugins.filter(p => p.id !== 'tanstack-start-cookies'),
    })
    await runMigrations()

    const masterOf = (sqlite: typeof fresh.sqlite) =>
      sqlite
        .prepare(
          "SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all()
    expect(masterOf(second.sqlite)).toEqual(masterOf(fresh.sqlite))
  })
})
