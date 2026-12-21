import { execFileSync } from 'node:child_process'

/**
 * Runs SQL against this worktree's local D1 database, for state the app
 * cannot create itself. The SQL is run as given: interpolate only values the
 * test generates.
 */
export const executeLocalSql = (sql: string) => {
  execFileSync(
    'pnpm',
    ['exec', 'wrangler', 'd1', 'execute', 'DB', '--local', '--command', sql],
    { stdio: 'pipe' },
  )
}
