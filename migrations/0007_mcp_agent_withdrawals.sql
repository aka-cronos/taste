-- Agents the owner has disconnected at least once. Refresh tokens and codes
-- issued before approvals were tracked name none, so this is what tells the
-- ones of a withdrawn approval apart after the agent is approved again.
-- Better Auth creates its own tables at runtime, so there are no foreign keys.

CREATE TABLE mcp_agent_withdrawals (
  client_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (client_id, user_id)
) WITHOUT ROWID;
