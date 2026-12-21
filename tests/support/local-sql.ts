import { execFileSync } from 'node:child_process'

/**
 * Runs SQL against this worktree's local D1 database, for state the app
 * cannot create itself. The SQL is run as given: interpolate only values the
 * test generates. Returns the rows of the first statement.
 */
export const executeLocalSql = (sql: string) => {
  const output = execFileSync(
    'pnpm',
    [
      'exec',
      'wrangler',
      'd1',
      'execute',
      'DB',
      '--local',
      '--json',
      '--command',
      sql,
    ],
    { encoding: 'utf8', stdio: 'pipe' },
  )
  const statements: { results: Record<string, unknown>[] }[] =
    JSON.parse(output)
  return statements[0]?.results ?? []
}
