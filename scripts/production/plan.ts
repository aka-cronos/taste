// Pure parts of the production release (#100): reading Cloudflare API
// responses, which uploaded version a SHA maps to, which version is live,
// the smoke check and the run summary.
// `release.ts` does the I/O. Node runs this file directly (type stripping),
// so it uses erasable TypeScript only.

import { z } from 'zod'

export type Mode = 'deploy' | 'rollback'

// Only `success` and `result` matter, as in Wrangler: other envelope fields
// (`errors`, `messages`, `result_info`) vary by endpoint and can be null.
const apiEnvelope = z.object({
  errors: z.unknown().optional(),
  result: z.unknown().optional(),
  success: z.boolean(),
})

/** Names the fields that failed and why, never their values: run logs are public. */
function describeIssues(error: z.ZodError): string {
  return error.issues
    .map(issue => `${issue.path.join('.') || '(root)'}: ${issue.code}`)
    .join('; ')
}

function errorMessages(errors: unknown): string | undefined {
  if (!Array.isArray(errors)) {
    return
  }
  const messages = errors
    .map(e =>
      typeof e === 'object' && e !== null && 'message' in e
        ? String(e.message)
        : undefined,
    )
    .filter(Boolean)
  return messages.length > 0 ? messages.join('; ') : undefined
}

/** The `result` of a Cloudflare API response, checked against `schema`. */
export function apiResult<T>(
  path: string,
  status: number,
  body: unknown,
  schema: z.ZodType<T>,
): T {
  const envelope = apiEnvelope.safeParse(body)
  if (!envelope.success) {
    throw new Error(
      `Cloudflare API ${path} answered ${status} with a body that is not an API response (${describeIssues(envelope.error)}).`,
    )
  }
  if (status < 200 || status >= 300 || !envelope.data.success) {
    const reason = errorMessages(envelope.data.errors) ?? 'no error message'
    throw new Error(`Cloudflare API ${path} answered ${status}: ${reason}.`)
  }
  const result = schema.safeParse(envelope.data.result)
  if (!result.success) {
    throw new Error(
      `Cloudflare API ${path} returned an unexpected result (${describeIssues(result.error)}).`,
    )
  }
  return result.data
}

// Workers Builds tags every upload with its commit (`--tag
// "$WORKERS_CI_COMMIT_SHA"`, see docs/deployment.md).
export const TAG_ANNOTATION = 'workers/tag'

const FULL_SHA = /^[0-9a-f]{40}$/u

export interface WorkerVersion {
  annotations?: Record<string, string | undefined>
  id: string
  metadata: { created_on: string }
}

export interface Deployment {
  created_on: string
  versions: { percentage: number; version_id: string }[]
}

function newestFirst<T>(items: T[], createdOn: (item: T) => string): T[] {
  return [...items].sort((a, b) => createdOn(b).localeCompare(createdOn(a)))
}

/** The newest uploaded version tagged with `sha`; a retried build uploads twice. */
export function versionForSha(
  versions: WorkerVersion[],
  sha: string,
): WorkerVersion | undefined {
  return newestFirst(
    versions.filter(v => v.annotations?.[TAG_ANNOTATION] === sha),
    v => v.metadata.created_on,
  )[0]
}

/** The commit a version was built from, when its tag holds one. */
export function versionSha(version: WorkerVersion): string | undefined {
  const tag = version.annotations?.[TAG_ANNOTATION]
  return tag && FULL_SHA.test(tag) ? tag : undefined
}

/** The version serving most traffic in the newest deployment. */
export function liveVersionId(deployments: Deployment[]): string | undefined {
  const [latest] = newestFirst(deployments, d => d.created_on)
  if (!latest) {
    return
  }
  return [...latest.versions].sort((a, b) => b.percentage - a.percentage)[0]
    ?.version_id
}

export function missingVersionMessage(mode: Mode, sha: string): string {
  const common = `No uploaded version of \`taste\` is tagged ${sha}.`
  if (mode === 'deploy') {
    return `${common} Check that Workers Builds finished for this commit (dashboard → Workers & Pages → taste → Deployments → Builds); its upload tags the version with the commit.`
  }
  return `${common} Commits merged before Workers Builds tagged its uploads have no tag, and only the 100 most recent versions can be deployed. Pick a later commit, or roll back from the dashboard (Deployments → Rollback).`
}

export interface SmokeResult {
  detail: string
  ok: boolean
}

export interface SmokeOptions {
  attempts: number
  delayMs: number
  fetch: (url: string) => Promise<Response>
}

async function probe(
  origin: string,
  fetchUrl: SmokeOptions['fetch'],
): Promise<SmokeResult> {
  try {
    const health = await fetchUrl(`${origin}/api/health`)
    const body = await health.text()
    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch {
      parsed = undefined
    }
    const healthy =
      health.status === 200 &&
      typeof parsed === 'object' &&
      parsed !== null &&
      'd1' in parsed &&
      'ok' in parsed &&
      'r2' in parsed &&
      parsed.d1 === true &&
      parsed.ok === true &&
      parsed.r2 === true
    if (!healthy) {
      return { detail: `health ${health.status} ${body}`, ok: false }
    }
    const home = await fetchUrl(`${origin}/`)
    await home.body?.cancel()
    if (home.status !== 200) {
      return { detail: `health 200, home ${home.status}`, ok: false }
    }
    return { detail: `health 200 ${body}, home 200`, ok: true }
  } catch (error) {
    return {
      detail: error instanceof Error ? error.message : String(error),
      ok: false,
    }
  }
}

/** Checks the live site, retrying while the new version propagates. */
export async function smoke(
  origin: string,
  options: SmokeOptions,
): Promise<SmokeResult> {
  let result: SmokeResult = { detail: 'not run', ok: false }
  for (let attempt = 1; attempt <= options.attempts; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each attempt waits for the previous one
    result = await probe(origin, options.fetch)
    if (result.ok) {
      return result
    }
    if (attempt < options.attempts) {
      await new Promise(resolve => setTimeout(resolve, options.delayMs))
    }
  }
  return result
}

export interface ReleaseReport {
  error: string | undefined
  liveSha: string | undefined
  /** Files under migrations/ that differ; undefined when git could not compare. */
  migrations: string[] | undefined
  mode: Mode
  ref: string
  sha: string | undefined
  smoke: SmokeResult | undefined
  versionId: string | undefined
}

function migrationLines(report: ReleaseReport): string[] {
  if (!report.versionId) {
    return []
  }
  if (!report.liveSha) {
    return [
      '**Migrations:** could not check: the version that was live has no commit tag. Compare `migrations/` by hand and run `pnpm db:migrate:remote` if needed.',
    ]
  }
  if (!report.migrations) {
    return [
      `**Migrations:** could not check: git could not compare \`${report.liveSha}\` with this commit. Compare \`migrations/\` by hand.`,
    ]
  }
  if (report.migrations.length === 0) {
    return [
      `**Migrations:** none between the previous live commit \`${report.liveSha}\` and this one.`,
    ]
  }
  const files = report.migrations.map(file => `- \`${file}\``)
  const advice =
    report.mode === 'deploy'
      ? 'Apply them before relying on this version: `pnpm db:migrate:remote`.'
      : 'A rollback does not undo them; the older version must still read the current schema.'
  return [
    `> [!WARNING]\n> **Migrations** differ between the previous live commit \`${report.liveSha}\` and this one. ${advice}`,
    '',
    ...files,
  ]
}

export function renderSummary(report: ReleaseReport): string {
  const title =
    report.mode === 'deploy' ? 'Deploy production' : 'Rollback production'
  let smokeLine = '**Smoke check:** not run.'
  if (report.smoke) {
    smokeLine = report.smoke.ok
      ? `**Smoke check:** passed (${report.smoke.detail}).`
      : `**Smoke check:** failed (${report.smoke.detail}). Run **Rollback production** with the previous live commit${report.liveSha ? ` \`${report.liveSha}\`` : ''}.`
  }
  const lines = [
    `## ${title}`,
    '',
    `- Ref: \`${report.ref}\``,
    `- SHA: ${report.sha ? `\`${report.sha}\`` : 'not resolved'}`,
    `- Version: ${report.versionId ? `\`${report.versionId}\`` : 'not deployed'}`,
    '',
  ]
  if (report.error) {
    lines.push(`**Error:** ${report.error}`, '')
  }
  lines.push(smokeLine, '', ...migrationLines(report))
  return `${lines.join('\n')}\n`
}
