// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest'
import { buildWorker, startColdIsolate } from '@/test/isolate/start'

/*
 * Runs the production build in workerd, the only place where a promise dies
 * with the request that created it. A request must never await a promise that
 * another request started (#205).
 */

const HEALTHY = {
  '/': 200,
  '/api/auth/get-session': 200,
  '/api/health': 200,
  '/settings': 404,
}

type Isolate = Awaited<ReturnType<typeof startColdIsolate>>

async function answers(isolate: Isolate) {
  const entries = await Promise.all(
    Object.keys(HEALTHY).map(
      async path => [path, await isolate.status(path)] as const,
    ),
  )
  return Object.fromEntries(entries)
}

beforeAll(buildWorker, 60_000)

describe('requests that share an isolate', () => {
  it('answers pages after a request that ends before auth setup finishes', async () => {
    await using isolate = await startColdIsolate()
    // Without a token, the answer is ready before auth setup is.
    expect(await isolate.status('/mcp', { method: 'POST' })).toBe(401)
    expect(await answers(isolate)).toEqual(HEALTHY)
  }, 30_000)

  // Where a first request has to stop to leave a promise pending depends on
  // how the build loads its modules, so this covers all of its early turns.
  it.concurrent.for([0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16])(
    'answers pages after a first request canceled at turn %i',
    { timeout: 30_000 },
    async (turns, { expect: check }) => {
      await using isolate = await startColdIsolate()
      check(await isolate.cancel('/', turns)).toBe('canceled')
      check(await answers(isolate)).toEqual(HEALTHY)
    },
  )

  it('answers concurrent first requests', async () => {
    await using isolate = await startColdIsolate()
    const [mcp, ...pages] = await Promise.all([
      isolate.status('/mcp', { method: 'POST' }),
      ...Array.from({ length: 5 }, () => answers(isolate)),
    ])
    expect(mcp).toBe(401)
    expect(pages).toEqual(pages.map(() => HEALTHY))
  }, 30_000)
})
