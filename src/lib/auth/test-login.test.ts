// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { AuthEnv } from '@/lib/auth/options'
import { createAuthOptions } from '@/lib/auth/options'
import { ownerFromSession } from '@/lib/auth/owner'
import { testLoginPassword } from '@/lib/auth/test-login'
import { cookieHeader, createTestAuth } from '@/test/auth'
import { createTestD1 } from '@/test/d1'

const OWNER = 'owner@example.com'
const PASSWORD = 'a-test-login-password-of-32-chars'
const LOCAL = 'http://localhost:3000'

const localEnv = {
  BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters',
  BETTER_AUTH_URL: LOCAL,
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  OWNER_EMAIL: OWNER,
  TEST_LOGIN_PASSWORD: PASSWORD,
}

async function setup(overrides: Partial<AuthEnv> = {}) {
  const { auth, count, env } = await createTestAuth({
    env: { ...localEnv, ...overrides },
  })
  const { origin } = new URL(env.BETTER_AUTH_URL)
  const signIn = (password: string, headers: Record<string, string> = {}) =>
    auth.handler(
      new Request(`${origin}/api/auth/test-login`, {
        body: JSON.stringify({ password }),
        headers: { 'content-type': 'application/json', origin, ...headers },
        method: 'POST',
      }),
    )
  return { auth, count, env, signIn }
}

describe('testLoginPassword', () => {
  it.each([LOCAL, 'http://127.0.0.1:3007', 'http://localhost:51234'])(
    'is on for the loopback URL %s',
    url => {
      expect(testLoginPassword({ ...localEnv, BETTER_AUTH_URL: url })).toBe(
        PASSWORD,
      )
    },
  )

  it.each([
    ['a production URL', { BETTER_AUTH_URL: 'https://taste.akacronos.com' }],
    [
      'a Preview URL',
      { BETTER_AUTH_URL: 'https://auth-taste.example.workers.dev' },
    ],
    [
      'a host that only starts with localhost',
      {
        BETTER_AUTH_URL: 'http://localhost.example.com',
      },
    ],
    ['a malformed URL', { BETTER_AUTH_URL: 'localhost:3000' }],
    ['HTTPS on localhost', { BETTER_AUTH_URL: 'https://localhost:3000' }],
    ['a missing URL', { BETTER_AUTH_URL: undefined }],
    [
      'the Preview OAuth proxy',
      {
        OAUTH_PROXY_URL: 'https://auth-taste.example.workers.dev',
      },
    ],
    ['a missing password', { TEST_LOGIN_PASSWORD: undefined }],
    ['an empty password', { TEST_LOGIN_PASSWORD: '' }],
    ['a password under 24 characters', { TEST_LOGIN_PASSWORD: 'x'.repeat(23) }],
  ])('is off with %s', (_, overrides) => {
    expect(testLoginPassword({ ...localEnv, ...overrides })).toBeNull()
  })
})

describe('test login endpoint', () => {
  it('signs in as the owner with the right password', async () => {
    const { auth, count, env, signIn } = await setup()
    const response = await signIn(PASSWORD)
    expect(response.status).toBe(200)
    const session = await auth.api.getSession({
      headers: new Headers({ cookie: cookieHeader(response) }),
    })
    expect(ownerFromSession(session, env.OWNER_EMAIL)).toMatchObject({
      email: OWNER,
    })
    expect(count('user')).toBe(1)
    expect(count('session')).toBe(1)
  })

  it('reuses the existing owner row', async () => {
    const { count, signIn } = await setup()
    expect((await signIn(PASSWORD)).status).toBe(200)
    expect((await signIn(PASSWORD)).status).toBe(200)
    expect(count('user')).toBe(1)
    expect(count('session')).toBe(2)
  })

  it('rejects a wrong password without creating anything', async () => {
    const { count, signIn } = await setup()
    const response = await signIn(`${PASSWORD}-wrong`)
    expect(response.status).toBe(401)
    expect(response.headers.getSetCookie()).toEqual([])
    expect(count('user')).toBe(0)
    expect(count('session')).toBe(0)
  })

  it('refuses to sign in without an owner address', async () => {
    const { count, signIn } = await setup({ OWNER_EMAIL: ' ' })
    expect((await signIn(PASSWORD)).status).toBe(403)
    expect(count('user')).toBe(0)
  })

  it('caps sign-in attempts', async () => {
    const { signIn } = await setup()
    const statuses: number[] = []
    for (let attempt = 0; attempt < 11; attempt += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: attempts must hit the limiter in order
      statuses.push((await signIn('wrong')).status)
    }
    expect(statuses.slice(0, 10)).toEqual(new Array(10).fill(401))
    expect(statuses[10]).toBe(429)
  })

  it('caps attempts even when the client rotates its IP headers', async () => {
    const { signIn } = await setup()
    const statuses: number[] = []
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const ip = `203.0.113.${attempt + 1}`
      // biome-ignore lint/performance/noAwaitInLoops: attempts must hit the limiter in order
      const response = await signIn('wrong', {
        'cf-connecting-ip': ip,
        'x-forwarded-for': ip,
      })
      statuses.push(response.status)
    }
    expect(statuses.slice(0, 10)).toEqual(new Array(10).fill(401))
    expect(statuses[10]).toBe(429)
  })

  it.each([
    ['production', { BETTER_AUTH_URL: 'https://taste.example.com' }],
    ['no password', { TEST_LOGIN_PASSWORD: undefined }],
  ])('does not exist in %s', async (_, overrides) => {
    const { count, signIn } = await setup(overrides)
    expect((await signIn(PASSWORD)).status).toBe(404)
    expect(count('session')).toBe(0)
  })

  it('does not exist behind the Preview OAuth proxy', () => {
    const proxy = 'https://auth-taste.example.workers.dev'
    const options = createAuthOptions(
      {
        ...localEnv,
        AUTH_PREVIEW_HOST: '*-taste.example.workers.dev',
        BETTER_AUTH_URL: proxy,
        DB: createTestD1().db,
        OAUTH_PROXY_URL: proxy,
      },
      new Request(`${proxy}/api/auth/get-session`),
    )
    expect(options.plugins.map(plugin => plugin.id)).not.toContain('test-login')
  })
})
