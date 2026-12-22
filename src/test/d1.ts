import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'

// Node 22 leaves `node:sqlite` out of `builtinModules`, so a static import
// makes Vite try to bundle it for jsdom tests, and fail.
const sqliteModule = process.getBuiltinModule('node:sqlite')

const MIGRATIONS_DIR = join(import.meta.dirname, '../../migrations')

/** D1 rejects a statement with more bound parameters than this. */
export const D1_MAX_BOUND_PARAMETERS = 100

type Row = Record<string, unknown>

class Statement {
  readonly db: DatabaseSync
  readonly sql: string
  readonly params: SQLInputValue[]

  constructor(db: DatabaseSync, sql: string, params: SQLInputValue[] = []) {
    this.db = db
    this.sql = sql
    this.params = params
  }

  bind(...params: unknown[]) {
    if (params.length > D1_MAX_BOUND_PARAMETERS) {
      throw new Error(
        `D1_ERROR: too many SQL variables (${params.length} > ${D1_MAX_BOUND_PARAMETERS})`,
      )
    }
    return new Statement(this.db, this.sql, params as SQLInputValue[])
  }

  all<T = Row>() {
    return Promise.resolve(this.execute<T>())
  }

  first<T = Row>(column?: string) {
    const row = this.db.prepare(this.sql).get(...this.params) as Row | undefined
    if (!row) {
      return Promise.resolve(null)
    }
    return Promise.resolve((column ? row[column] : row) as T)
  }

  run() {
    return Promise.resolve(this.execute())
  }

  /** Runs the statement, returning its rows (if any) and its changes. */
  execute<T = Row>() {
    const statement = this.db.prepare(this.sql)
    if (statement.columns().length > 0) {
      const results = statement.all(...this.params) as T[]
      return { meta: { changes: 0 }, results, success: true }
    }
    const { changes } = statement.run(...this.params)
    return {
      meta: { changes: Number(changes) },
      results: [] as T[],
      success: true,
    }
  }
}

/**
 * An in-memory SQLite database with this repo's migrations applied, behind
 * the subset of the D1 API the app uses. Like D1, it runs with foreign keys
 * on, runs a batch as one transaction (all or nothing) and rejects a
 * statement with more than 100 bound parameters.
 */
export function createTestD1() {
  const sqlite = new sqliteModule.DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON')
  for (const file of readdirSync(MIGRATIONS_DIR).sort()) {
    if (file.endsWith('.sql')) {
      sqlite.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'))
    }
  }
  const db = {
    batch: (statements: Statement[]) => {
      // node:sqlite is synchronous, so no other statement runs in between.
      sqlite.exec('BEGIN')
      try {
        const results = statements.map(statement => statement.execute())
        sqlite.exec('COMMIT')
        return Promise.resolve(results)
      } catch (error) {
        sqlite.exec('ROLLBACK')
        return Promise.reject(error)
      }
    },
    exec: (sql: string) => {
      sqlite.exec(sql)
      return Promise.resolve({ count: 0, duration: 0 })
    },
    prepare: (sql: string) => new Statement(sqlite, sql),
  }
  return { db: db as unknown as D1Database, sqlite }
}
