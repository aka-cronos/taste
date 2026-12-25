# Settings, taste profile & agents

Where the owner signs out, sees which agents can use `/mcp` and cuts their access, manages their taste profile, and finds the Taste project's feedback links.

## Sub-features

- Drawer over any page (`?settings=true`, masked to `/settings`) and the full page at `/settings`, with the same content.
- Account: the signed-in email and `Sign out`, the app's only one. From the drawer it returns to the page under it; from `/settings` it lands on `Page not found`.
- Feedback: `Report on GitHub` and `Message on X`, each in a new tab, the same on every install.
- MCP URL with `Copy MCP URL`, and setup steps for Claude, ChatGPT and Codex.
- Taste profile: published memories, newest first, with `Add memory`, `Edit <text>` and `Delete <text>`. One form is open at a time; the other `Edit` buttons and `Add memory` stay disabled meanwhile. Evidence thumbnails open `/items/<id>`, and Back returns to Settings.
- One row per OAuth consent: client name (or client ID), `Pending` or `Connected`, approved date, last used date, and `Disconnect <name>` behind a confirmation.
- Signed-out protection: `/settings` renders `Page not found`, and `?settings=true` opens nothing.

## How to get to it (user POV)

Sign in as the owner and click the gear (`Settings`) in the header.

## Driving it with e2e

- **Preconditions**: the `owner` session. `connectMcpClient` in `tests/support/mcp.ts` approves the client `mcpClient` registers and returns its tokens; its row starts as `Pending`.
- Call a tool with the token → the row reads `Connected` once the list loads again.
- Disconnect it → its next `/mcp` call returns `401` with the same access token, and its refresh token returns `400` `invalid_grant`.

## Gotchas

- Leaving Settings with an unsaved memory opens `Discard changes?`; `Cancel` in the form drops the draft without asking.
- The evidence picker offers published items only and matches whole words, like the gallery search. While more items match, its last option is `Show more`, which loads the next page (48 items a page) and keeps the search and the picks.
- `Sign out` revokes the session: a flow that taps it signs in on its own at `/test-login`, apart from the shared `owner` session.
- `mcpClient` registers one client per worker and role, named `e2e MCP client <role> <random>`: find its row by `client.name`. Reuse the default role, and `second` when a flow needs two clients or two scopes at once; each registration counts against a limit of 5 a minute.
- Approved agents are global to the database. A test that approves one builds on `mcpClientTest`, and a test that needs none on `noAgentsTest`, which disconnects them all. Ask `mcpAccessToken` for the token in each test: it approves again when the last one was cut.
- Tokens belong to the approval they came from: after `Disconnect`, approving the same client again leaves its old tokens rejected.
- The last use is stored at most once a minute.
