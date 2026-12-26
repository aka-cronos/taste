# Cloudflare Workers Builds

The owner connects Cloudflare to GitHub in the dashboard. Workers Builds builds and uploads every version. GitHub Actions verifies changes, and two workflows that only the owner runs serve an uploaded version in production; their Cloudflare token lives only in the GitHub environment `production`.

## Connect the repository

1. In the Cloudflare dashboard, open **Workers & Pages** and select **taste**.
   If the Worker does not exist yet, select **Create application > GitHub** and
   select **aka-cronos/taste** instead.
2. For the existing Worker, select **Settings > Builds > Connect**. Authorize the
   Cloudflare GitHub App for this repository and select **aka-cronos/taste**.
3. Set the root directory to the repository root, the production branch to `main`,
   the build command to `pnpm run build`, and the deploy command to:

   ```sh
   pnpm exec wrangler versions upload --tag "$WORKERS_CI_COMMIT_SHA" --message "$WORKERS_CI_BRANCH $WORKERS_CI_COMMIT_SHA"
   ```

   A merge then uploads a new version without serving it, tagged with its commit SHA (Workers Builds sets `WORKERS_CI_COMMIT_SHA`). The **Deploy production** workflow finds the version by that tag; an untagged version cannot be deployed from GitHub (see [environments](agents/environments.md)). Keep the Worker name `taste` to match `wrangler.jsonc`.
   Set the build variable `NODE_VERSION` to `22` and use the pnpm version declared
   in `package.json`. Save the connection.
4. Under **Settings > Build > Branch control**, enable **Preview Builds** for all
   non-production branches. Use `pnpm exec wrangler preview` as the Preview command.
   Configure Preview bindings and variables in Cloudflare; Previews have their
   own settings. Enable the GitHub pull request comments integration when offered.
5. Confirm the production custom domain is `taste.akacronos.com`, matching
   `wrangler.jsonc`. After merging, check the production build, then run
   **Deploy production** (below), which serves the uploaded version and checks
   `/api/health`.
   Push a PR branch and check that Cloudflare posts a working Preview URL.

A preview does not deploy to the production custom domain. Review contributions
from forks before allowing them to build with account resources.

See Cloudflare's [Builds setup](https://developers.cloudflare.com/workers/ci-cd/builds/)
and [branch controls](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/).

## Production deploy and rollback workflows

`Deploy production` and `Rollback production` (`.github/workflows/`) run only when the owner dispatches them. They serve a version Workers Builds already uploaded with the lockfile's `wrangler` (`pnpm exec wrangler versions deploy`), then smoke-check `/api/health` and `/`. Agents never run, re-run or approve them. How to use them is in [environments](agents/environments.md).

Set them up once:

1. In Cloudflare, create an API token with **Workers Scripts: Edit**, limited to the account that holds `taste`.
2. In GitHub, open **Settings > Environments** and create `production`. Under **Deployment branches and tags**, allow only `main`. Add no required reviewers: dispatching the workflow is the authorization.
3. In that environment, add the secret `CLOUDFLARE_API_TOKEN` with the token and the variable `CLOUDFLARE_ACCOUNT_ID` with the account id. Keep no Cloudflare secret at the repository or organization level.

The workflows do not apply D1 migrations. Run `pnpm db:migrate:remote` before a deploy whose commits add files under `migrations/`; the run summary warns when they do.

## Image versions of existing items

New images get their lighter versions and a blurred placeholder when they are saved. Images saved before those features, or while the Images binding failed or was over its free allowance, show their original, or a grey box while they load, until you run the backfill. It makes only what each image misses. When a migration asks for the lighter versions again, as `0009_smaller_previews.sql` does, images keep showing the ones they have until the backfill replaces them and deletes the old files. It is safe to run again: it skips images already settled and MP4 clips, and retries those that failed.

1. Apply the migrations and deploy the version that has them, in that order. Run the backfill only after the deploy: the previous version would make the old versions again.
2. Open the site you want to backfill (production, or a Preview for the shared Preview data) and sign in as the owner.
3. Run this in the browser's developer console on that site:

   ```js
   let after = ''
   do {
     const response = await fetch(`/api/image-variants?after=${encodeURIComponent(after)}`, { method: 'POST' })
     if (!response.ok) throw new Error(`HTTP ${response.status}`)
     const { failed, next, processed } = await response.json()
     console.log({ failed, processed })
     after = next
   } while (after)
   ```

The endpoint answers 403 unless the `Origin` header is the site's own origin. The browser sends it for you; from `curl`, add it next to the owner's session cookie: `-H "Origin: https://<site>"`.

Each request handles up to 10 images and reports how many it processed and the ids of the items with one that failed; the reason is in Workers Logs. A PNG, JPEG or WebP image without anything uses three transformations; one that has its placeholder and gets its lighter versions made again uses two; one that only misses its placeholder, and any GIF, uses one. The free plan includes 5,000 a month: images beyond them fail until the next month, so run it again then.

Run it again while `failed` lists items, and stop when two runs return the same ids. A file that is corrupt or missing from storage fails every time: its item keeps working, with a grey box while the image loads or with no image at all.

## Shared Preview resources

All PR Previews share the `taste-preview` D1 database and the
`taste-images-preview` R2 bucket declared under `previews` in `wrangler.jsonc`.
They are separate from production, but changes in one Preview affect other
Previews that use the same resources. Use synthetic test data only.

For your own Cloudflare account, create these resources before the first Preview:

```sh
pnpm exec wrangler d1 create taste-preview --update-config=false
pnpm exec wrangler r2 bucket create taste-images-preview --update-config=false
```

Replace `previews.d1_databases[0].database_id` with the ID returned by D1. The
committed database ID is a public resource identifier, not an access credential.
Preview URLs are public unless you configure access controls in Cloudflare.

## Activate branch protection

Manage `protect-main` directly in the repository's **Settings > Rules > Rulesets**
on GitHub. The repository does not store or synchronize a ruleset payload.

Before activating it, open a PR containing the CI workflow and wait until its
`ci` and `e2e` checks have reported at least once. Select both from GitHub
Actions as required. The `audit` job is informational and is not a required
status check. The agent process statuses (`verify`, `review/spec`,
`review/design`, `risk`) are commit statuses set by the owner's token, so
require them from any source, once something in the process sets them.

If the ruleset already exists, inspect and update it rather than creating a
duplicate. Confirm it is active with no bypass actors before merging.

## Google sign-in on every Preview

Previews use Better Auth's OAuth Proxy with a fixed trusted Preview named `auth`:
`https://auth-taste.cronos-b0a.workers.dev`. Google returns to that Preview,
which exchanges the authorization code and sends an encrypted profile back to
the originating branch. The branch checks `OWNER_EMAIL` and creates its session
in the Preview database. Production uses its own direct Google flow and secrets;
the proxy plugin is disabled there.

The committed `previews.vars` config supplies `OAUTH_PROXY_URL`,
`AUTH_PREVIEW_HOST` and a Preview-safe `BETTER_AUTH_URL`. Dynamic base URL
resolution accepts only this app's Preview host pattern, including per-commit
URLs. Other installations must change both the callback origin and host pattern.

In the **testing** Google OAuth client, keep the localhost redirect and register
this one additional authorized redirect URI:

```text
https://auth-taste.cronos-b0a.workers.dev/api/auth/callback/google
```

In Cloudflare's **Previews Base configuration**, configure `OWNER_EMAIL`,
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (the testing client), and a random
`BETTER_AUTH_SECRET` used only by Previews. All participating Previews must share
that Preview secret: it encrypts their proxy payloads as well as their sessions.
Never reuse the production secret. Only trusted branch code should receive these
credentials; a holder can assert identities to other participating Previews.

Base secrets are copied only to newly created Previews. For an existing Preview,
set its secrets too, or deploy with a protected JSON secrets file. Do not commit
that file or print its contents. Preview secrets can be managed with
`pnpm exec wrangler preview base-config secret` and
`pnpm exec wrangler preview secret --name <branch>`.

After building, deploy the fixed callback once with
`pnpm exec wrangler preview --name auth`. Ordinary PR builds keep using
`pnpm exec wrangler preview`. Keep the `auth` Preview available; do not delete
it during branch cleanup. Redeploy it when upgrading Better Auth: all
participating Previews must run compatible proxy versions. The Google consent
screen must allow the owner's account when the testing client is in Testing mode.

The fixed callback and each branch use `taste-preview` and
`taste-images-preview`, never production resources. A successful Preview build
alone does not verify Google sign-in; complete one real owner login after
registering the callback.
