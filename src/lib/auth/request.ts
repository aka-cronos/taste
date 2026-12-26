import { env } from 'cloudflare:workers'
import { getSessionCookie } from 'better-auth/cookies'
import type { Owner } from '@/lib/auth/owner'
import { ownerFromSession } from '@/lib/auth/owner'
import { ensureAuthSchema, getAuth } from '@/lib/auth/server'

/**
 * The owner behind a request's session cookie, or null. Server only.
 *
 * Most visitors send no session cookie, so they skip auth setup. A cookie that
 * is there proves nothing until Better Auth checks it.
 */
export async function ownerFromHeaders(
  headers: Headers,
): Promise<Owner | null> {
  if (!getSessionCookie(headers)) {
    return null
  }
  await ensureAuthSchema()
  const session = await getAuth().api.getSession({ headers })
  return ownerFromSession(session, env.OWNER_EMAIL)
}
