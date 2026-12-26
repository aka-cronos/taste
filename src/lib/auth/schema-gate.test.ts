import type { BetterAuthOptions } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { describe, expect, it, vi } from 'vitest'
import { createAuthOptions } from '@/lib/auth/options'
import { createSchemaGate, migrateAuthSchema } from '@/lib/auth/schema-gate'
import { TEST_AUTH_ENV } from '@/test/auth'
import { createTestD1 } from '@/test/d1'

describe('createSchemaGate', () => {
  it('stops migrating after the first successful run', async () => {
    const migrate = vi.fn(() => Promise.resolve())
    const ensure = createSchemaGate(migrate)
    await ensure()
    await ensure()
    expect(migrate).toHaveBeenCalledTimes(1)
  })

  it('does not make a caller wait on a run another caller started', async () => {
    const stuck = new Promise<void>(() => undefined)
    const migrate = vi
      .fn<() => Promise<void>>()
      .mockReturnValueOnce(stuck)
      .mockResolvedValue()
    const ensure = createSchemaGate(migrate)
    const first = ensure()
    await expect(ensure()).resolves.toBeUndefined()
    expect(first).toBeInstanceOf(Promise)
    expect(migrate).toHaveBeenCalledTimes(2)
  })

  it('retries once when a concurrent run created the table first', async () => {
    const migrate = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('table already exists'))
      .mockResolvedValue()
    await createSchemaGate(migrate)()
    expect(migrate).toHaveBeenCalledTimes(2)
  })

  it('surfaces a failure that persists and tries again on the next call', async () => {
    const migrate = vi.fn(() => Promise.reject(new Error('D1 unavailable')))
    const ensure = createSchemaGate(migrate)
    await expect(ensure()).rejects.toThrow('D1 unavailable')
    await expect(ensure()).rejects.toThrow('D1 unavailable')
    expect(migrate).toHaveBeenCalledTimes(4)
  })
})

describe('migrateAuthSchema', () => {
  const options = (db: D1Database) =>
    createAuthOptions({ ...TEST_AUTH_ENV, DB: db })
  const names = (sqlite: ReturnType<typeof createTestD1>['sqlite']) =>
    sqlite
      .prepare('SELECT type, name, sql FROM sqlite_master ORDER BY name')
      .all()

  it('creates the same schema as Better Auth, then finds nothing to do', async () => {
    const theirs = createTestD1()
    await (await getMigrations(options(theirs.db))).runMigrations()
    const ours = createTestD1()
    await migrateAuthSchema(options(ours.db))
    expect(names(ours.sqlite)).toEqual(names(theirs.sqlite))
    const batch = vi.spyOn(ours.db, 'batch')
    await migrateAuthSchema(options(ours.db))
    expect(batch.mock.calls.flat(2).join()).not.toContain('create')
    expect(names(ours.sqlite)).toEqual(names(theirs.sqlite))
  })

  // What an upgrade of Better Auth asks of production.
  it.each([
    ['empty tables', false],
    ['tables with rows', true],
  ])(
    'adds columns and indexes to %s as Better Auth does',
    async (_case, rows) => {
      const upgraded = (db: D1Database) =>
        ({
          ...options(db),
          session: {
            additionalFields: {
              device: { index: true, required: false, type: 'string' },
            },
          },
          user: {
            additionalFields: {
              locale: { defaultValue: 'en', required: false, type: 'string' },
              nickname: { index: true, required: false, type: 'string' },
            },
          },
        }) satisfies BetterAuthOptions
      const existing = async () => {
        const { db, sqlite } = createTestD1()
        await (await getMigrations(options(db))).runMigrations()
        if (rows) {
          sqlite.exec(`
          INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
          VALUES ('u1', 'Someone', 'owner@example.com', 1, '2026-01-01', '2026-01-01');
          INSERT INTO session (id, token, userId, expiresAt, createdAt, updatedAt)
          VALUES ('s1', 't1', 'u1', '2027-01-01', '2026-01-01', '2026-01-01')`)
        }
        return { db, sqlite }
      }
      const content = ({ sqlite }: Awaited<ReturnType<typeof existing>>) => ({
        schema: names(sqlite),
        sessions: sqlite.prepare('SELECT * FROM session').all(),
        users: sqlite.prepare('SELECT * FROM user').all(),
      })
      const theirs = await existing()
      const ours = await existing()
      const before = names(ours.sqlite)
      await (await getMigrations(upgraded(theirs.db))).runMigrations()
      const ensure = createSchemaGate(() =>
        migrateAuthSchema(upgraded(ours.db)),
      )
      await Promise.all(Array.from({ length: 8 }, ensure))
      expect(content(ours)).toEqual(content(theirs))
      expect(content(ours).users).toHaveLength(rows ? 1 : 0)
      // Two indexes more, so the comparison above is about a real change.
      expect(names(ours.sqlite)).toHaveLength(before.length + 2)
    },
  )

  it('lets every concurrent request on a new database through', async () => {
    const { db } = createTestD1()
    const ensure = createSchemaGate(() => migrateAuthSchema(options(db)))
    await expect(
      Promise.all(Array.from({ length: 8 }, ensure)),
    ).resolves.toHaveLength(8)
  })
})
