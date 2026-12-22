/** Which OAuth client, and on behalf of which user. */
export interface Agent {
  clientId: string
  userId: string
}

/** The agents that had an approval withdrawn, even if approved again since. */
export function agentWithdrawals(db: D1Database) {
  return {
    has: async ({ clientId, userId }: Agent) => {
      const row = await db
        .prepare(
          'SELECT 1 FROM mcp_agent_withdrawals WHERE client_id = ? AND user_id = ?',
        )
        .bind(clientId, userId)
        .first()
      return row !== null
    },
    record: async ({ clientId, userId }: Agent) => {
      await db
        .prepare(
          'INSERT OR IGNORE INTO mcp_agent_withdrawals (client_id, user_id) VALUES (?, ?)',
        )
        .bind(clientId, userId)
        .run()
    },
  }
}
