-- When each connected agent used the MCP server. Keyed by its OAuth consent
-- (Better Auth's `oauthConsent.id`), so an agent that is disconnected and
-- approved again starts over. Better Auth creates its own tables at runtime,
-- so there is no foreign key.

CREATE TABLE mcp_agent_usage (
  consent_id TEXT PRIMARY KEY,
  -- Unix epoch milliseconds.
  first_used_at INTEGER NOT NULL,
  -- Written at most once a minute. Unix epoch milliseconds.
  last_used_at INTEGER NOT NULL
) WITHOUT ROWID;
