/** How stale the recorded last use may get before a call writes it again. */
const WRITE_INTERVAL_MS = 60_000

/**
 * When each agent used the MCP server, by the id of its OAuth consent.
 * Times are Unix epoch milliseconds.
 */
export function agentUsage(db: D1Database) {
  return {
    forget: async (consentId: string) => {
      await db
        .prepare('DELETE FROM mcp_agent_usage WHERE consent_id = ?')
        .bind(consentId)
        .run()
    },
    lastUses: async () => {
      const { results } = await db
        .prepare('SELECT consent_id, last_used_at FROM mcp_agent_usage')
        .all<{ consent_id: string; last_used_at: number }>()
      return new Map(results.map(row => [row.consent_id, row.last_used_at]))
    },
    /** Records a use; it changes no row within a minute of the last one. */
    record: async (consentId: string, now: number) => {
      await db
        .prepare(
          `INSERT INTO mcp_agent_usage (consent_id, first_used_at, last_used_at)
           VALUES (?1, ?2, ?2)
           ON CONFLICT (consent_id) DO UPDATE SET last_used_at = excluded.last_used_at
           WHERE last_used_at <= excluded.last_used_at - ${WRITE_INTERVAL_MS}`,
        )
        .bind(consentId, now)
        .run()
    },
  }
}
