// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { NOT_AUTHORIZED } from '@/lib/auth/owner'
import { createTestAuth } from '@/test/auth'

const OWNER = 'owner@example.com'

// Runs the real Better Auth sign-in flow against an in-memory SQLite database.
async function setup() {
  const { count, signInWithGoogle } = await createTestAuth({
    env: { OWNER_EMAIL: ` ${OWNER.toUpperCase()} ` },
  })
  return { signIn: signInWithGoogle, userCount: () => count('user') }
}

describe('owner-only sign-in', () => {
  it('lets the owner sign in and keeps one user row', async () => {
    const { signIn, userCount } = await setup()

    const first = await signIn(OWNER)
    expect(first.status).toBe(200)
    expect(first.headers.get('set-cookie')).toContain('session_token')

    expect((await signIn(OWNER)).status).toBe(200)
    expect(userCount()).toBe(1)
  })

  it('rejects any other Google account without creating a user', async () => {
    const { signIn, userCount } = await setup()

    const response = await signIn('intruder@example.com')
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: NOT_AUTHORIZED })
    expect(response.headers.get('set-cookie')).toBeNull()
    expect(userCount()).toBe(0)
  })

  it('rejects the owner address when Google has not verified it', async () => {
    const { signIn, userCount } = await setup()

    expect((await signIn(OWNER, false)).status).toBe(403)
    expect(userCount()).toBe(0)
  })
})
