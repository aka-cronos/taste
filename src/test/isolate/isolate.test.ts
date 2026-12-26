import { describe, expect, it } from 'vitest'
import { startColdIsolate } from '@/test/isolate/start'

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

/**
 * Nobody signed it, so it opens nothing. Requests without a session cookie skip
 * auth setup, and this makes a page run it.
 */
const COOKIE = { cookie: '__Secure-better-auth.session_token=forged.unsigned' }

type Isolate = Awaited<ReturnType<typeof startColdIsolate>>

async function answers(isolate: Isolate) {
  const withCookie = isolate.status('/', { headers: COOKIE })
  const entries = await Promise.all(
    Object.keys(HEALTHY).map(
      async path => [path, await isolate.status(path)] as const,
    ),
  )
  expect(await withCookie).toBe(200)
  return Object.fromEntries(entries)
}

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
      check(await isolate.cancel('/', turns, COOKIE)).toBe('canceled')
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

  // The first visitor's page view needs no auth, so it leaves the isolate warm
  // and the auth tables still missing.
  it.each([
    ['before any other request', false],
    ['after a page view without a session', true],
  ])(
    'creates the auth tables of a new database for concurrent requests %s',
    async (_when, warm) => {
      await using complete = await startColdIsolate()
      await using isolate = await startColdIsolate({ newDatabase: true })
      if (warm) {
        expect(await isolate.status('/')).toBe(200)
      }
      const pages = await Promise.all(
        Array.from({ length: 5 }, () => answers(isolate)),
      )
      expect(pages).toEqual(pages.map(() => HEALTHY))
      expect(await isolate.schema()).toEqual(await complete.schema())
    },
    30_000,
  )
})
