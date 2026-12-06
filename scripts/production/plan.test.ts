import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { ReleaseReport, WorkerVersion } from './plan.ts'
import {
  apiResult,
  liveVersionId,
  missingVersionMessage,
  renderSummary,
  smoke,
  versionForSha,
  versionSha,
} from './plan.ts'

const SHA_A = 'a'.repeat(40)
const SHA_B = 'b'.repeat(40)

function version(id: string, createdOn: string, tag?: string): WorkerVersion {
  return {
    annotations: tag ? { 'workers/tag': tag } : {},
    id,
    metadata: { created_on: createdOn },
  }
}

describe('versionForSha', () => {
  it('returns the newest version tagged with the SHA', () => {
    const versions = [
      version('old', '2026-12-01T10:00:00Z', SHA_A),
      version('other', '2026-12-01T12:00:00Z', SHA_B),
      version('retry', '2026-12-01T11:00:00Z', SHA_A),
    ]
    expect(versionForSha(versions, SHA_A)?.id).toBe('retry')
  })

  it('returns undefined when no version carries the SHA', () => {
    const versions = [version('untagged', '2026-12-01T10:00:00Z')]
    expect(versionForSha(versions, SHA_A)).toBeUndefined()
  })
})

describe('apiResult', () => {
  const items = z.object({ items: z.array(z.object({ id: z.string() })) })

  it('returns the result when errors and messages are null', () => {
    const body = {
      errors: null,
      messages: null,
      result: { items: [{ id: 'v1' }] },
      success: true,
    }
    expect(apiResult('/versions', 200, body, items)).toEqual({
      items: [{ id: 'v1' }],
    })
  })

  it('returns the result when the envelope has no errors key', () => {
    const body = { result: { items: [] }, success: true }
    expect(apiResult('/versions', 200, body, items)).toEqual({ items: [] })
  })

  it('reports the error messages of a failure without a result key', () => {
    const body = {
      errors: [{ code: 10_000, message: 'Authentication error' }],
      success: false,
    }
    expect(() => apiResult('/versions', 403, body, items)).toThrow(
      'answered 403: Authentication error',
    )
  })

  it('reports the API error messages when the call fails', () => {
    const body = {
      errors: [{ code: 10_000, message: 'Authentication error' }],
      result: null,
      success: false,
    }
    expect(() => apiResult('/versions', 403, body, items)).toThrow(
      'answered 403: Authentication error',
    )
  })

  it('names the mismatched fields without their values', () => {
    const body = {
      errors: [],
      result: { items: [{ id: 42, secret: 'value' }] },
      success: true,
    }
    let message = ''
    try {
      apiResult('/versions', 200, body, items)
    } catch (error) {
      message = error instanceof Error ? error.message : ''
    }
    expect(message).toContain('items.0.id: invalid_type')
    expect(message).not.toContain('42')
  })

  it('rejects a body that is not an API response', () => {
    expect(() => apiResult('/versions', 200, null, items)).toThrow(
      'not an API response',
    )
  })
})

describe('versionSha', () => {
  it('reads a full SHA from the tag', () => {
    expect(versionSha(version('v', '2026-12-01T10:00:00Z', SHA_A))).toBe(SHA_A)
  })

  it('ignores tags that are not a full SHA', () => {
    expect(
      versionSha(version('v', '2026-12-01T10:00:00Z', 'release-1')),
    ).toBeUndefined()
    expect(versionSha(version('v', '2026-12-01T10:00:00Z'))).toBeUndefined()
  })
})

describe('liveVersionId', () => {
  it('returns the version with most traffic in the newest deployment', () => {
    const deployments = [
      {
        created_on: '2026-12-01T10:00:00Z',
        versions: [{ percentage: 100, version_id: 'older' }],
      },
      {
        created_on: '2026-12-02T10:00:00Z',
        versions: [
          { percentage: 10, version_id: 'canary' },
          { percentage: 90, version_id: 'live' },
        ],
      },
    ]
    expect(liveVersionId(deployments)).toBe('live')
  })

  it('returns undefined without deployments', () => {
    expect(liveVersionId([])).toBeUndefined()
  })
})

describe('missingVersionMessage', () => {
  it('names the SHA and the reasons for a deploy', () => {
    const message = missingVersionMessage('deploy', SHA_A)
    expect(message).toContain(SHA_A)
    expect(message).toContain('Workers Builds')
  })

  it('explains that untagged commits cannot be rolled back to', () => {
    const message = missingVersionMessage('rollback', SHA_A)
    expect(message).toContain(SHA_A)
    expect(message).toContain('no tag')
  })
})

function response(status: number, body: string) {
  return new Response(body, { status })
}

const HEALTHY = '{"d1":true,"ok":true,"r2":true}'

describe('smoke', () => {
  it('passes when health reports every binding and the home page answers 200', async () => {
    const calls: string[] = []
    const result = await smoke('https://example.test', {
      attempts: 1,
      delayMs: 0,
      fetch: url => {
        calls.push(String(url))
        return Promise.resolve(
          String(url).endsWith('/api/health')
            ? response(200, HEALTHY)
            : response(200, '<html></html>'),
        )
      },
    })
    expect(result.ok).toBe(true)
    expect(calls).toEqual([
      'https://example.test/api/health',
      'https://example.test/',
    ])
  })

  it('fails when a binding is down', async () => {
    const result = await smoke('https://example.test', {
      attempts: 2,
      delayMs: 0,
      fetch: url =>
        Promise.resolve(
          String(url).endsWith('/api/health')
            ? response(503, '{"d1":false,"ok":false,"r2":true}')
            : response(200, ''),
        ),
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('503')
  })

  it('fails when the home page does not answer 200', async () => {
    const result = await smoke('https://example.test', {
      attempts: 1,
      delayMs: 0,
      fetch: url =>
        Promise.resolve(
          String(url).endsWith('/api/health')
            ? response(200, HEALTHY)
            : response(500, 'boom'),
        ),
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('500')
  })

  it('retries until the new version answers', async () => {
    let healthCalls = 0
    const result = await smoke('https://example.test', {
      attempts: 3,
      delayMs: 0,
      fetch: url => {
        if (String(url).endsWith('/api/health')) {
          healthCalls += 1
          return Promise.resolve(
            healthCalls < 2 ? response(503, '{}') : response(200, HEALTHY),
          )
        }
        return Promise.resolve(response(200, ''))
      },
    })
    expect(result.ok).toBe(true)
    expect(healthCalls).toBe(2)
  })

  it('treats a network error as a failed attempt', async () => {
    const result = await smoke('https://example.test', {
      attempts: 1,
      delayMs: 0,
      fetch: () => Promise.reject(new Error('connection reset')),
    })
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('connection reset')
  })
})

describe('renderSummary', () => {
  const base: ReleaseReport = {
    error: undefined,
    liveSha: SHA_B,
    migrations: [],
    mode: 'deploy',
    ref: 'main',
    sha: SHA_A,
    smoke: { detail: 'health 200, home 200', ok: true },
    versionId: 'version-1',
  }

  it('names the ref, SHA, version and smoke result', () => {
    const text = renderSummary(base)
    expect(text).toContain('`main`')
    expect(text).toContain(SHA_A)
    expect(text).toContain('version-1')
    expect(text).toContain('passed')
  })

  it('points at Rollback production when the smoke check fails', () => {
    const text = renderSummary({
      ...base,
      smoke: { detail: 'health 503', ok: false },
    })
    expect(text).toContain('failed')
    expect(text).toContain('Rollback production')
  })

  it('reminds the owner about migrations in the range', () => {
    const text = renderSummary({
      ...base,
      migrations: ['migrations/0004_tags.sql'],
    })
    expect(text).toContain('migrations/0004_tags.sql')
    expect(text).toContain('pnpm db:migrate:remote')
  })

  it('says when the live version had no SHA to compare', () => {
    const text = renderSummary({ ...base, liveSha: undefined })
    expect(text).toContain('could not check')
  })

  it('says when git could not compare migrations', () => {
    const text = renderSummary({ ...base, migrations: undefined })
    expect(text).toContain('could not check')
    expect(text).not.toContain('none between')
  })

  it('reports an error that stopped the run', () => {
    const text = renderSummary({
      ...base,
      error: 'No uploaded version',
      smoke: undefined,
      versionId: undefined,
    })
    expect(text).toContain('No uploaded version')
    expect(text).toContain('not run')
    expect(text).not.toContain('Migrations')
  })
})
