# Settings & connected agents

Where the owner sees which agents can use `/mcp` and cuts their access.

## Sub-features

- Drawer over any page (`?settings=true`, masked to `/settings`) and the full page at `/settings`, with the same content.
- MCP URL with `Copy MCP URL`, and setup steps for Claude, ChatGPT and Codex.
- One row per OAuth consent: client name (or client ID), `Pending` or `Connected`, approved date, last used date, and `Disconnect <name>` behind a confirmation.
- Signed-out protection: `/settings` renders `Page not found`, and `?settings=true` opens nothing.

## How to get to it (user POV)

Sign in as the owner and click the gear (`Settings`) in the header.

## Driving it with e2e

- **Preconditions**: the `owner` session. `startAuthorization` in `tests/support/mcp.ts` registers a client; approving it adds a `Pending` row.
- Call a tool with the token → the row reads `Connected` once the list loads again.
- Disconnect it → its next `/mcp` call returns `401` with the same access token, and its refresh token returns `400` `invalid_grant`.

## Gotchas

- The client registered by `tests/support/mcp.ts` is always named `e2e MCP client`, and every flow that connects one leaves a row, so names repeat in a shared database.
- `receiveCode` keeps the last redirect: when approving the same client twice, wait for a code that differs from the first.
- The last use is stored at most once a minute.
