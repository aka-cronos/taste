---
name: verify-taste
description: Verify a change in Taste's real web app and MCP server: launch, doctor, drive with e2e, capture evidence, and clean up.
---

# Verify Taste

Project-specific facts for verifying Taste. Follow the verify playbook for the procedure, statuses, rounds, and report format; use this skill for how to run, check, drive, and clean up Taste itself.

## Surface

- **Primary**: Web app (TanStack Start on Cloudflare Workers) — public gallery (`/`), item pages (`/items/$id`), owner inbox (`/inbox`, `/inbox/memories`, `/inbox/discarded`), private collections (`/collections`, `/collections/$id`), published memories (`/memories`), settings (`/settings`), and MCP OAuth consent (`/mcp/authorize`).
- **Secondary**: Private MCP server (`/mcp`) with OAuth 2.1 discovery (`/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`) and health endpoint (`/api/health`).
- **Isolation**: Each worktree has its own local D1 database and R2 bucket under `.wrangler/state/` and can run on its own port (`3000`–`3009`). Local auth follows the request's loopback origin, so cookie POSTs and MCP consent work on `127.0.0.1:<port>`; Google sign-in itself only completes on `http://localhost:3000`–`3009`.

## Launch

From a worktree root with an empty or existing local database:

```sh
pnpm install --frozen-lockfile
cp .dev.vars.example .dev.vars   # or `envsync` when configured
pnpm db:migrate:local
pnpm db:seed                     # optional: 9 published + 2 inbox items with SVG images
```

Start the dev server on a free port (pick an unused port between `3000` and `3009`; check with `lsof -iTCP:<port> -sTCP:LISTEN`) and record its PID:

```sh
mkdir -p .e2e/logs
E2E_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false \
  pnpm exec vite dev --host 127.0.0.1 --port <port> --strictPort \
  > .e2e/logs/app.log 2>&1 &
echo $! > .e2e/app.pid
```

**Readiness**: the app is usable when both hold:

1. `curl -sf http://127.0.0.1:<port>/api/health` returns `{"d1":true,"ok":true,"r2":true}`.
2. `curl -sf http://127.0.0.1:<port>/` returns HTTP 200 with HTML containing `Taste`.

**Reusing the running app with `e2e`**:

```sh
E2E_TELEMETRY_DISABLED=1 APP_URL=http://127.0.0.1:<port> pnpm test:e2e
```

Without `APP_URL`, `e2e.config.ts` starts its own `vite dev` instance on a random free port (`http://127.0.0.1:0`) against this worktree's `.wrangler/state/`.

## Doctor

Run the read-only doctor script before driving and again after any unexpected failure:

```sh
.agents/skills/verify-taste/scripts/doctor.sh <port> [expected-commit-sha]
```

It checks that the recorded PID is alive (when `.e2e/app.pid` exists), `HEAD` matches the expected commit (when given), `/api/health` reports `d1: true`, `r2: true`, `ok: true`, and `/` responds with HTTP 200.

**Test login**: owner flows are driven through the non-production test login at `/test-login`. It is on only when `BETTER_AUTH_URL` is http on `localhost` or `127.0.0.1`, no OAuth proxy is set, and `TEST_LOGIN_PASSWORD` in `.dev.vars` has at least 24 characters; otherwise `/test-login` renders `Page not found`. `envsync` renders the password from the vault; without it, set one with `openssl rand -hex 24`. Never use it against production or Previews.

## Drive

- Walk the running app through `e2e mcp` pointed at `http://127.0.0.1:<port>`.
- **Test login**: `tests/auth.setup.e2e.ts` signs in at `/test-login` with `credentials.user('owner')` (username `OWNER_EMAIL`, password `TEST_LOGIN_PASSWORD`, both read from the environment or `.dev.vars`) and saves session `owner`. Restore it with `{ session: 'owner' }`. In an `e2e mcp` walk, open `/test-login`, type the `owner` password and press `Sign in as test owner`; it lands on `/inbox`.
- **Synthetic data**: `pnpm db:seed` inserts deterministic items `seed-01` through `seed-09` (published) and `seed-10` through `seed-11` (inbox, hidden from public routes), plus generated SVG images in local R2. Rerunning `pnpm db:seed` replaces `seed-*` rows and leaves other rows intact.
- **Item teardown**: tests that create items import `ownedTest` from `tests/support/owned.ts` and push every created item's path to `ownedPaths`; cleanup deletes them through the app's server functions, pass or fail. A test that deletes an item as the owner does calls `deleteItemFromPage` from the same file. A discarded link or image leaves a record in `/inbox/discarded`: push `{ path, discardedLabel }` to `ownedItems` instead, and cleanup forgets the record too.
- **Hydration**: a server-rendered control looks ready before React handles its taps. After `app.open` or a reload, call `waitForHydration` with a selector for the control the test is about to use (any node in the same inbox row will do), or `waitForEditForm` before filling the item edit form, both from `tests/support/hydration.ts`. `networkidle` does not prove hydration.
- **Notes**: tests that publish a note through the add dialog call `publishNote` from `tests/support/publish-note.ts` and push the path it returns to `ownedPaths`; they never repeat the dialog steps.
- **Images**: the same rule with `publishImage` from `tests/support/publish-image.ts`, which draws a PNG at a given size or uploads exact bytes. Use a label unique to the run: saving the bytes of an existing item creates no new item.
- **Inbox count**: the count covers items and memories, and is global to the database every worker shares. A test that moves items into or out of the inbox or memories (UI, MCP `save_item` or `save_memory`) builds on `inboxWriterTest`, and a test that asserts the header count builds on `inboxCountTest`, both from `tests/support/inbox.ts`; `inboxCountTest` waits until it has the inbox to itself. Run one `e2e run` per database at a time: the lock covers a single run.
- **Seeded items**: tests that need items without testing how they are added insert them with `seedItems(app, items)` from `tests/support/seed-items.ts`, and own their removal like any other item.
- **Local SQL**: tests that need other rows or columns the app cannot create await `executeLocalSql(app, sql)` from `tests/support/local-sql.ts`. It goes through the running dev server, the database's only writer during a run: a second process writing the file (`wrangler d1 execute`, `pnpm db:seed`) makes writes fail with `SQLITE_BUSY`, so seed and migrate between runs.
- **MCP server**: endpoint is `http://127.0.0.1:<port>/mcp`. Unauthenticated requests return `401` with a `WWW-Authenticate` header pointing to `/.well-known/oauth-protected-resource`. Authenticated MCP tool calls (`search_items`, `get_item`, `list_tags`, `save_item`, `update_item`) require an OAuth access token. `tests/support/mcp.ts` gets one through the real flow with the `owner` session (`mcpAccessToken`) and calls tools with `callTool`; see `tests/mcp-media.e2e.ts`.
- **Feature map**: see [features/README.md](features/README.md) for routes, user journeys, and gotchas.

## Evidence

- Save screenshots and recordings to `.evidence/<issue>/` (gitignored; attached to PR comments via `--attach`).
- Prove each criterion with the observable end state on screen. For writes, reload the page or read the stored value back to prove persistence.
- Record one video of the walk whenever the PR touches `uiFiles` in `.agents/process.json`.

## Production

Production URL is in `.agents/process.json` (`https://taste.akacronos.com`); there is no staging environment. Production walks are strictly read-only and signed out:

- `GET /api/health` returns `{"d1":true,"ok":true,"r2":true}`.
- `/` renders the public gallery, search input, type filter, tags filter, theme toggle, and item drawer.
- `/items/<id>` renders a published item with its metadata and share tags; unknown IDs render `Item not found`.
- `/inbox`, `/inbox/memories`, `/inbox/discarded`, `/collections`, `/memories` and `/settings` render `Page not found` when signed out.
- `POST /mcp` without a bearer token returns `401` with `WWW-Authenticate`.

## Cleanup

Stop only the process this run started, using the PID recorded in `.e2e/app.pid` (never kill by process name):

```sh
if [ -f .e2e/app.pid ]; then
  kill "$(cat .e2e/app.pid)" 2>/dev/null || true
  rm -f .e2e/app.pid
fi
```

Leave `.evidence/<issue>/` intact until the PR merges or closes.
