import { beforeEach, expect, it, vi } from 'vitest'
import { ownerFromHeaders } from '@/lib/auth/request'
import type { TestAuth } from '@/test/auth'
import { cookieHeader, createTestAuth, TEST_OWNER } from '@/test/auth'

const worker = vi.hoisted(() => ({ env: {} }))
vi.mock('cloudflare:workers', () => worker)

let auth: TestAuth

beforeEach(async () => {
  auth = await createTestAuth()
  worker.env = auth.env
})

const withCookie = (cookie: string) => new Headers({ cookie })

async function signedInCookie() {
  return cookieHeader(await auth.signInWithGoogle())
}

// First, while this file's isolate has not checked the auth tables yet.
it('resolves to no owner without a session cookie, leaving auth alone', async () => {
  const prepare = vi.spyOn(auth.db, 'prepare')
  const batch = vi.spyOn(auth.db, 'batch')
  // Building Better Auth reads the secret first.
  const secret = vi.fn(() => auth.env.BETTER_AUTH_SECRET)
  worker.env = Object.defineProperty({ ...auth.env }, 'BETTER_AUTH_SECRET', {
    enumerable: true,
    get: secret,
  })
  expect(await ownerFromHeaders(new Headers())).toBeNull()
  expect(await ownerFromHeaders(withCookie('theme=dark'))).toBeNull()
  expect(prepare).not.toHaveBeenCalled()
  expect(batch).not.toHaveBeenCalled()
  expect(secret).not.toHaveBeenCalled()
})

it('recognises the owner behind a valid session cookie', async () => {
  const owner = await ownerFromHeaders(withCookie(await signedInCookie()))
  expect(owner).toEqual({ email: TEST_OWNER, image: null, name: 'Someone' })
})

it('resolves to no owner for a cookie nobody signed', async () => {
  const forged = 'better-auth.session_token=forged.signature'
  expect(await ownerFromHeaders(withCookie(forged))).toBeNull()
})

it('resolves to no owner once the session has expired', async () => {
  const cookie = await signedInCookie()
  auth.sqlite.prepare("UPDATE session SET expiresAt = '2020-01-01'").run()
  // Only the token: the signed session cache outlives the row for minutes.
  const token = cookie
    .split('; ')
    .filter(part => part.includes('session_token'))
    .join('; ')
  expect(await ownerFromHeaders(withCookie(token))).toBeNull()
})
