import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { WebApp } from '@e2e-dev/web'

/**
 * Runs SQL against this worktree's local D1 database, for state the app
 * cannot create itself. The SQL is run as given: interpolate only values the
 * test generates. Returns the rows of the first statement.
 */
export const executeLocalSql = async (_app: WebApp, sql: string) => {
  const { stdout } = await promisify(execFile)('pnpm', [
    'exec',
    'wrangler',
    'd1',
    'execute',
    'DB',
    '--local',
    '--json',
    '--command',
    sql,
  ])
  const statements: { results: Record<string, unknown>[] }[] =
    JSON.parse(stdout)
  return statements[0]?.results ?? []
}
