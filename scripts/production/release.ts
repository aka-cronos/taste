// Publishes the version Workers Builds uploaded for a commit on `main` (#100).
// Run by the `Deploy production` and `Rollback production` workflows only;
// agents never run it. It never builds: it serves an existing version.
//
//   RELEASE_MODE=deploy|rollback RELEASE_REF=<ref or SHA> \
//   CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… node scripts/production/release.ts

import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { z } from 'zod'
import {
  liveVersionId,
  type Mode,
  missingVersionMessage,
  type ReleaseReport,
  renderSummary,
  smoke,
  versionForSha,
  versionSha,
} from './plan.ts'

const WORKER = 'taste'
const ORIGIN = 'https://taste.akacronos.com'
const MAIN = 'origin/main'
const SHORT_OR_FULL_SHA = /^[0-9a-f]{7,40}$/u

class ReleaseError extends Error {}

const envelope = z.object({
  errors: z.array(z.object({ message: z.string() })).optional(),
  result: z.unknown(),
  success: z.boolean(),
})

const versionsResult = z.object({
  items: z.array(
    z.object({
      annotations: z.record(z.string(), z.string().optional()).optional(),
      id: z.string(),
      metadata: z.object({ created_on: z.string() }),
    }),
  ),
})

const deploymentsResult = z.object({
  deployments: z.array(
    z.object({
      created_on: z.string(),
      versions: z.array(
        z.object({ percentage: z.number(), version_id: z.string() }),
      ),
    }),
  ),
})

function env(name: string): string {
  const value = process.env[name]
  if (!value) {
    throw new ReleaseError(`Missing environment variable ${name}.`)
  }
  return value
}

/** Runs git; undefined when it exits non-zero. */
function git(args: string[]): string | undefined {
  const result = spawnSync('git', args, { encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() : undefined
}

/** Resolves the input once to a full SHA and checks it is on `main`. */
function resolveSha(mode: Mode, ref: string): string {
  if (ref.startsWith('-')) {
    throw new ReleaseError(`Invalid ref \`${ref}\`.`)
  }
  if (mode === 'rollback' && !SHORT_OR_FULL_SHA.test(ref)) {
    throw new ReleaseError(`\`${ref}\` is not a commit SHA.`)
  }
  // A branch name resolves against the remote, so `main` means origin/main.
  const sha =
    git(['rev-parse', '--verify', '--quiet', `origin/${ref}^{commit}`]) ??
    git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
  if (!sha) {
    throw new ReleaseError(`\`${ref}\` does not name a commit in this repo.`)
  }
  if (git(['merge-base', '--is-ancestor', sha, MAIN]) === undefined) {
    throw new ReleaseError(
      `${sha} is not on \`main\`. Only merged commits reach production.`,
    )
  }
  return sha
}

async function cloudflare<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const account = env('CLOUDFLARE_ACCOUNT_ID')
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${WORKER}${path}`,
    { headers: { authorization: `Bearer ${env('CLOUDFLARE_API_TOKEN')}` } },
  )
  const body = envelope.safeParse(await response.json().catch(() => null))
  if (!(response.ok && body.success && body.data.success)) {
    const reason =
      body.data?.errors?.map(e => e.message).join('; ') ?? 'unexpected body'
    throw new ReleaseError(
      `Cloudflare API ${path} answered ${response.status}: ${reason}.`,
    )
  }
  const result = schema.safeParse(body.data.result)
  if (!result.success) {
    throw new ReleaseError(
      `Cloudflare API ${path} returned an unexpected result.`,
    )
  }
  return result.data
}

/** Files under migrations/ that differ; undefined when git cannot compare. */
function migrationsBetween(from: string, to: string): string[] | undefined {
  const out = git(['diff', '--name-only', from, to, '--', 'migrations/'])
  return out === undefined ? undefined : out.split('\n').filter(Boolean)
}

function writeOutputs(report: ReleaseReport) {
  const summaryFile = process.env.GITHUB_STEP_SUMMARY
  const text = renderSummary(report)
  if (summaryFile) {
    appendFileSync(summaryFile, text)
  } else {
    process.stdout.write(text)
  }
  if (report.migrations && report.migrations.length > 0) {
    process.stdout.write(
      `::warning title=Migrations::${report.migrations.join(', ')} changed between the live commit and ${report.sha}.\n`,
    )
  }
}

function fail(message: string) {
  process.stdout.write(`::error::${message.replaceAll('\n', ' ')}\n`)
}

async function main(): Promise<boolean> {
  const mode = env('RELEASE_MODE')
  if (mode !== 'deploy' && mode !== 'rollback') {
    throw new ReleaseError('RELEASE_MODE must be deploy or rollback.')
  }
  const ref = env('RELEASE_REF').trim()
  const report: ReleaseReport = {
    error: undefined,
    liveSha: undefined,
    migrations: [],
    mode,
    ref,
    sha: undefined,
    smoke: undefined,
    versionId: undefined,
  }
  try {
    report.sha = resolveSha(mode, ref)
    const [versions, { deployments }] = await Promise.all([
      cloudflare('/versions?deployable=true', versionsResult),
      cloudflare('/deployments', deploymentsResult),
    ])
    const target = versionForSha(versions.items, report.sha)
    if (!target) {
      throw new ReleaseError(missingVersionMessage(mode, report.sha))
    }
    const liveId = liveVersionId(deployments)
    const live = versions.items.find(v => v.id === liveId)
    report.liveSha = live ? versionSha(live) : undefined
    if (report.liveSha) {
      report.migrations = migrationsBetween(report.liveSha, report.sha)
    }

    execFileSync(
      'pnpm',
      [
        'exec',
        'wrangler',
        'versions',
        'deploy',
        `${target.id}@100%`,
        '--yes',
        '--message',
        `${mode === 'deploy' ? 'Deploy' : 'Rollback'} ${report.sha} (GitHub Actions)`,
      ],
      { stdio: 'inherit' },
    )
    report.versionId = target.id

    report.smoke = await smoke(ORIGIN, {
      attempts: 6,
      delayMs: 10_000,
      fetch: url =>
        fetch(url, {
          headers: { 'cache-control': 'no-cache' },
          redirect: 'manual',
        }),
    })
    if (!report.smoke.ok) {
      fail(
        `Smoke check failed: ${report.smoke.detail}. Run Rollback production.`,
      )
    }
    return report.smoke.ok
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error)
    fail(report.error)
    return false
  } finally {
    writeOutputs(report)
  }
}

// Settings missing before the report exists still end with a clear error.
process.exitCode = (await main().catch((error: unknown) => {
  fail(error instanceof Error ? error.message : String(error))
  return false
}))
  ? 0
  : 1
