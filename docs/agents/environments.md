# Environments

The app is one Cloudflare Worker (`taste`) with a D1 database (`DB`), an R2 bucket (`BUCKET`) and the Cloudflare Images binding (`IMAGES`). Setup of the Git connection, Previews and the ruleset is in [docs/deployment.md](../deployment.md).

| Environment | URL                             | Data                                                                         | Deploys                                                         |
| ----------- | ------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Local       | `http://localhost:<port>`       | Each worktree's own D1 and R2 in `.wrangler/state/`                          | `pnpm dev`; see `worktree.md`                                   |
| Preview     | Posted by Cloudflare on each PR | Shared `taste-preview` D1 and `taste-images-preview` R2; synthetic data only | Automatically on every push to a PR branch                      |
| Production  | `https://taste.akacronos.com`   | `taste` D1 and `taste-images` R2                                             | Manually, by the owner, with the **Deploy production** workflow |

There is no staging. The check after a merge runs in production, after the owner's go.

## Test login

Local dev and CI have a password sign-in at `/test-login` so e2e flows and agents can act as the owner without Google (#93). It is on only when `BETTER_AUTH_URL` is http on `localhost` or `127.0.0.1`, no OAuth proxy is set, and `TEST_LOGIN_PASSWORD` has at least 24 characters, so it never exists in production or on Previews.

- **Local**: `envsync` renders `TEST_LOGIN_PASSWORD` into `.dev.vars` from the vault (`taste` item, field `TEST_LOGIN_PASSWORD`).
- **CI**: the `e2e` job generates a new password for each run; there is no repository secret.

## Production deploy

Merging to `main` builds the Worker in Cloudflare Workers Builds and uploads a new version (`wrangler versions upload`) without serving it. Workers Builds tags each upload with its commit SHA (see [deployment.md](../deployment.md)), so every commit on `main` maps to one version. The owner makes it live with the **Deploy production** workflow:

1. If the change adds a file under `migrations/`, apply it first: `pnpm db:migrate:remote`. Migrations are forward-only and must keep the running version working, since it serves traffic until step 2. The auth tables need no migration; the Worker creates them on the first request that needs auth.
2. GitHub → Actions → **Deploy production** → Run workflow from `main`, with `git-ref` set to `main` or a commit on `main`. The workflow resolves the ref once to a full SHA, refuses a SHA that is not on `main`, finds the version uploaded for that SHA and serves it with `pnpm exec wrangler versions deploy <version-id>@100% -y`. It never builds or runs the gates; CI ran them on the PR.
3. The workflow then smoke-checks production: `https://taste.akacronos.com/api/health` must answer `{"d1":true,"ok":true,"r2":true}` and `/` must answer 200. A failure fails the run; it does not roll back on its own.
4. Read the run summary: the ref, the SHA, the version id, the smoke result, and a warning when `migrations/` changed between the live commit and this one. Then check the flows the change touched.

Running the workflow is the authorization: the `production` environment has no required reviewers. Both production workflows run only on `workflow_dispatch`, share the concurrency group `production-deploy` and can only run from `main`. A second run waits for the first instead of cancelling it, but GitHub keeps only one waiting run: a third dispatch replaces the waiting one. Dispatch one release at a time and wait for it to finish.

**Agents never run, dispatch, re-run or approve `Deploy production` or `Rollback production`.** They prepare the release summary; the owner runs the workflow.

## Rollback

GitHub → Actions → **Rollback production** → Run workflow, with `sha` set to an earlier commit on `main`. It runs the same checks and smoke check as a deploy and fails with a clear message when that commit has no uploaded version: commits merged before Workers Builds tagged its uploads, and versions older than the 100 most recent, cannot be targeted. For those, use the dashboard: Workers & Pages → `taste` → Deployments → the version → Rollback.

A rollback changes code only: it does not undo migrations or data changes, so a migration that the previous version cannot read needs a new forward migration instead. The run summary lists the migration files that differ between the live commit and the rollback target.

## Tokens

- **GitHub environment `production`** holds the only Cloudflare credential in GitHub: the secret `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit on the `taste` account) and the variable `CLOUDFLARE_ACCOUNT_ID`. Only the two production workflows use that environment. No repository-level secret holds a Cloudflare token; CI only verifies.
- **Workers Builds** uploads versions with Cloudflare's own build token, managed in the dashboard.
- **Agents** hold no token that can deploy or change production resources. A machine where agents run does not keep a `wrangler login` session, which grants the whole account.
- **Previews** use their own secrets (see `deployment.md`), never production's.

## Error signal

Production errors and logs go to Workers Logs (`observability` is enabled in `wrangler.jsonc`): dashboard → Workers & Pages → `taste` → Logs, filtered by level `error`. `wrangler tail taste --format json` streams live requests. An agent reads them only with a read-only logs token from the owner; without one, it asks the owner for the relevant log lines.
