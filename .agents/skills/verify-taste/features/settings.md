# Settings, sign out & agents

Where the owner signs out, sees which agents can use `/mcp` and cuts their access, and finds the Taste project's feedback links.

## Sub-features

- Drawer over any page (`?settings=true`, masked to `/settings`) and the full page at `/settings`, with the same content.
- Account: the signed-in email and `Sign out`, the app's only one. From `/settings` it lands on `Page not found`.
- Feedback: `Report on GitHub` and `Message on X`, each in a new tab, the same on every install.
- MCP URL with `Copy MCP URL`, and setup steps for Claude, ChatGPT and Codex.
- One row per OAuth consent: client name (or client ID), `Pending` or `Connected`, approved date, last used date, and `Disconnect <name>` behind a confirmation.
- Signed-out protection: `/settings` renders `Page not found`, and `?settings=true` redirects to the page under it. A session that ends with the drawer open, by `Sign out` or a `401`, goes back to that page's URL the same way.

## How to get to it (user POV)

Sign in as the owner and click the gear (`Settings`) in the header.

## Driving it with e2e

- **Preconditions**: the `owner` session. `connectMcpClient` in `tests/support/mcp.ts` approves the client `mcpClient` registers and returns its tokens; its row starts as `Pending`.
- Call a tool with the token → the row reads `Connected` once the list loads again.
- Disconnect it → its next `/mcp` call returns `401` with the same access token, and its refresh token returns `400` `invalid_grant`.

## Gotchas

- `Sign out` revokes the session: a flow that taps it signs in on its own at `/test-login`, apart from the shared `owner` session.
- `mcpClient` returns the one client each role has, shared by every worker and named `e2e MCP client <role>`: find its row by `client.name`. A role keeps one fixed scope, because an approval replaces what the client's earlier tokens may do in every worker: `shared` reads and writes, `read-only` reads. A flow that needs another scope or disconnects its client adds a role to `MCP_ROLES` in `tests/auth.setup.e2e.ts`, which registers them all up front; registrations are limited to 5 a minute.
- Approved agents are global to the database. A test that disconnects agents passes `disconnectAgents` its own client, as `agentTest` in `tests/auth-settings.e2e.ts` does with `auth-a` and `auth-b`. Ask `mcpAccessToken` for the token in each test: it approves again when the last one was cut.
- Tokens belong to the approval they came from: after `Disconnect`, approving the same client again leaves its old tokens rejected.
- The last use is stored at most once a minute.
