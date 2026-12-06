// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createTestD1, D1_MAX_BOUND_PARAMETERS } from '@/test/d1'

const insertNote = (db: D1Database, id: string) =>
  db
    .prepare(
      `INSERT INTO items (id, type, description, origin, status, created_at, updated_at)
       VALUES (?, 'note', '', 'manual', 'inbox', 1, 1)`,
    )
    .bind(id)

describe('the test D1 adapter', () => {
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
})
