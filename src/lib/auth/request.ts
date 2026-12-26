import { env } from 'cloudflare:workers'
import type { Owner } from '@/lib/auth/owner'
import { ownerFromSession } from '@/lib/auth/owner'
import { ensureAuthSchema, getAuth } from '@/lib/auth/server'

/** Better Auth's name for it; over HTTPS `__Secure-` goes in front. */
const SESSION_COOKIE = 'better-auth.session_token'

/**
 * The owner behind a request's session cookie, or null. Server only.
 *
 * Most visitors send no session cookie, so they skip auth setup. A cookie that
 * is there proves nothing until Better Auth checks it. This only looks for the
 * name: `getSessionCookie` picks another one than Better Auth does when a
 * request repeats the cookie, and would turn the owner away.
 */
export async function ownerFromHeaders(
  headers: Headers,
): Promise<Owner | null> {
  if (!headers.get('cookie')?.includes(SESSION_COOKIE)) {
    return null
  }
  await ensureAuthSchema()
  const session = await getAuth().api.getSession({ headers })
  return ownerFromSession(session, env.OWNER_EMAIL)
}
