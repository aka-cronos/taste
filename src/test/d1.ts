import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'

// Node 22 leaves `node:sqlite` out of `builtinModules`, so a static import
// makes Vite try to bundle it for jsdom tests, and fail.
const sqliteModule = process.getBuiltinModule('node:sqlite')

const MIGRATIONS_DIR = join(import.meta.dirname, '../../migrations')
const MIGRATIONS = readdirSync(MIGRATIONS_DIR)
  .filter(file => file.endsWith('.sql'))
  .sort()
  .map(file => ({
    file,
    sql: readFileSync(join(MIGRATIONS_DIR, file), 'utf8'),
  }))

/** The migrations before the one numbered `number`, and those from it on. */
export function migrationsAround(number: string) {
  const sqlOf = (migrations: typeof MIGRATIONS) =>
    migrations.map(({ sql }) => sql).join('\n')
  return {
    before: sqlOf(MIGRATIONS.filter(({ file }) => file < number)),
    from: sqlOf(MIGRATIONS.filter(({ file }) => file >= number)),
  }
}

/** The schema the migrations end with: quicker to apply than each of them. */
const SCHEMA_SQL = migratedSchema()

function migratedSchema() {
  const sqlite = new sqliteModule.DatabaseSync(':memory:')
  sqlite.exec(MIGRATIONS.map(({ sql }) => sql).join('\n'))
  const statements = sqlite
    .prepare(
      `SELECT sql FROM sqlite_master
       WHERE sql IS NOT NULL AND name NOT IN
         (SELECT name FROM pragma_table_list WHERE type = 'shadow')
       ORDER BY rowid`,
    )
    .all()
    .map(row => `${row.sql};`)
  sqlite.close()
  return `BEGIN;${statements.join('\n')}COMMIT;`
}

/** D1 rejects a statement with more bound parameters than this. */
export const D1_MAX_BOUND_PARAMETERS = 100

type Row = Record<string, unknown>

function isSqlValue(value: unknown): value is SQLInputValue {
  return (
    value === null ||
    ['bigint', 'number', 'string'].includes(typeof value) ||
    ArrayBuffer.isView(value)
  )
}

/**
 * D1 lets its caller name the type of the rows a statement returns, and
 * nothing checks it, in production or here.
 */
function asRows<T>(rows: unknown[]) {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: D1's own API returns rows as whatever type its caller names
  return rows as T[]
}

function unsupported(method: string) {
  return new Error(`The test D1 adapter does not support ${method}.`)
}

function resultOf<T>(results: T[], changes: number): D1Result<T> {
  return {
    meta: {
      changed_db: changes > 0,
      changes,
      duration: 0,
      last_row_id: 0,
      rows_read: 0,
      rows_written: 0,
      size_after: 0,
    },
    results,
    success: true,
  }
}

class Statement implements D1PreparedStatement {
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
    const values = params.filter(isSqlValue)
    if (values.length < params.length) {
      throw new Error('D1_TYPE_ERROR: a bound value has an unsupported type')
    }
    return new Statement(this.db, this.sql, values)
  }

  all<T = Row>() {
    return Promise.resolve(this.execute<T>())
  }

  first<T = Row>(column?: string) {
    const row = this.db.prepare(this.sql).get(...this.params)
    const [value] = asRows<T>(row ? [column ? row[column] : row] : [])
    return Promise.resolve(value ?? null)
  }

  run<T = Row>() {
    return Promise.resolve(this.execute<T>())
  }

  raw(): Promise<never> {
    return Promise.reject(unsupported(`raw() (${this.sql})`))
  }

  /** Runs the statement, returning its rows (if any) and its changes. */
  execute<T = Row>() {
    const statement = this.db.prepare(this.sql)
    if (statement.columns().length > 0) {
      return resultOf(asRows<T>(statement.all(...this.params)), 0)
    }
    const { changes } = statement.run(...this.params)
    return resultOf<T>([], Number(changes))
  }
}

/**
 * An in-memory SQLite database with this repo's migrations applied, behind
 * the subset of the D1 API the app uses. Like D1, it runs with foreign keys
 * on, runs a batch as one transaction (all or nothing) and rejects a
 * statement with more than 100 bound parameters. Pass `schema` to start from
 * an older one.
 */
export function createTestD1(schema = SCHEMA_SQL) {
  const sqlite = new sqliteModule.DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON')
  sqlite.exec(schema)
  const db: D1Database = {
    batch: <T>(statements: D1PreparedStatement[]) => {
      // node:sqlite is synchronous, so no other statement runs in between.
      sqlite.exec('BEGIN')
      try {
        const results = statements.map(statement => {
          if (!(statement instanceof Statement)) {
            throw new Error('Prepare the statement with this database.')
          }
          return statement.execute<T>()
        })
        sqlite.exec('COMMIT')
        return Promise.resolve(results)
      } catch (error) {
        sqlite.exec('ROLLBACK')
        return Promise.reject(error)
      }
    },
    dump: () => Promise.reject(unsupported('dump()')),
    exec: (sql: string) => {
      sqlite.exec(sql)
      return Promise.resolve({ count: 0, duration: 0 })
    },
    prepare: (sql: string) => new Statement(sqlite, sql),
    withSession: () => {
      throw unsupported('withSession()')
    },
  }
  return { db, sqlite }
}

/** How many rows a table has. */
export function countRows(sqlite: DatabaseSync, table: string) {
  return Number(sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n)
}
