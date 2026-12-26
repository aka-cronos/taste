import { beforeEach, expect, it, vi } from 'vitest'
import { ownerFromHeaders } from '@/lib/auth/request'
import { getAuth } from '@/lib/auth/server'
import type { TestAuth } from '@/test/auth'
import { cookieHeader, createTestAuth, TEST_OWNER } from '@/test/auth'

const worker = vi.hoisted(() => ({ env: {} }))
vi.mock('cloudflare:workers', () => worker)

const NAME = 'better-auth.session_token'

let auth: TestAuth

beforeEach(async () => {
  auth = await createTestAuth()
  worker.env = auth.env
})

const withCookie = (cookie: string) => new Headers({ cookie })

async function signedInCookie() {
  return cookieHeader(await auth.signInWithGoogle())
}

/** Leaves out the signed session cache, which outlives the row for minutes. */
const tokenOnly = (cookie: string) =>
  cookie
    .split('; ')
    .filter(part => part.includes(NAME))
    .join('; ')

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
  const unrelated = [
    'theme=dark',
    // The name as a value, bare or after a pair of its own.
    `preference=${NAME}`,
    `preference=${NAME}=a.b`,
    `theme=dark; preference="${NAME}=a.b"`,
    // The name inside a longer one, on either side.
    `my-${NAME}=a.b`,
    `my __Secure-${NAME}=a.b`,
    `${NAME}_old=a.b`,
    `${NAME}.0=a.b`,
    `__Secure-my-${NAME}=a.b`,
    // Names that only look like it, and one without a value.
    `__Host-${NAME}=a.b`,
    'better-auth-session_token=a.b',
    NAME,
  ]
  for (const cookie of unrelated) {
    // biome-ignore lint/performance/noAwaitInLoops: one request at a time
    expect(await ownerFromHeaders(withCookie(cookie)), cookie).toBeNull()
    expect(prepare, cookie).not.toHaveBeenCalled()
    expect(secret, cookie).not.toHaveBeenCalled()
  }
  expect(prepare).not.toHaveBeenCalled()
  expect(batch).not.toHaveBeenCalled()
  expect(secret).not.toHaveBeenCalled()
})

it('recognises the owner behind a valid session cookie', async () => {
  const owner = await ownerFromHeaders(withCookie(await signedInCookie()))
  expect(owner).toEqual({ email: TEST_OWNER, image: null, name: 'Someone' })
})

// A browser can send both: a leftover cookie for another path or prefix.
it.each([
  [
    'a repeated one that is empty',
    'http://localhost:3000',
    (c: string) => `${c}; ${NAME}=`,
  ],
  [
    'an empty secure one',
    'http://localhost:3000',
    (c: string) => `__Secure-${NAME}=; ${c}`,
  ],
  [
    'a repeated secure one that is empty',
    'https://taste.example',
    (c: string) => `${c}; __Secure-${NAME}=`,
  ],
])(
  'recognises the owner when a valid cookie comes with %s',
  async (_case, origin, add) => {
    auth = await createTestAuth({
      env: { BETTER_AUTH_URL: origin },
    })
    worker.env = auth.env
    const headers = withCookie(add(tokenOnly(await signedInCookie())))
    const session = await getAuth().api.getSession({ headers })
    expect(session?.user.email).toBe(TEST_OWNER)
    expect(await ownerFromHeaders(headers)).toMatchObject({ email: TEST_OWNER })
  },
)

it.each([
  ['without a space after the semicolon', (c: string) => `theme=dark;${c};a=b`],
  ['between tabs and spaces', (c: string) => `theme=dark;\t  ${c}  ; a=b`],
  ['with spaces around the equals sign', (c: string) => c.replace('=', ' = ')],
  ['in quotes', (c: string) => `${c.replace('=', '="')}"`],
  ['after a part without a value', (c: string) => `flag; ;${c}`],
])('recognises the owner from a cookie %s', async (_case, write) => {
  const headers = withCookie(write(tokenOnly(await signedInCookie())))
  // Better Auth itself takes it, so the check before it must too.
  const session = await getAuth().api.getSession({ headers })
  expect(session?.user.email).toBe(TEST_OWNER)
  expect(await ownerFromHeaders(headers)).toMatchObject({ email: TEST_OWNER })
})

it('resolves to no owner for a cookie nobody signed', async () => {
  const forged = 'better-auth.session_token=forged.signature'
  expect(await ownerFromHeaders(withCookie(forged))).toBeNull()
})

it('resolves to no owner once the session has expired', async () => {
  const cookie = await signedInCookie()
  auth.sqlite.prepare("UPDATE session SET expiresAt = '2020-01-01'").run()
  expect(await ownerFromHeaders(withCookie(tokenOnly(cookie)))).toBeNull()
})
