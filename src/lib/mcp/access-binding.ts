import type { OAuthClaimExtensionInput } from '@better-auth/oauth-provider'
import type { BetterAuthOptions } from 'better-auth'
import { APIError } from 'better-auth/api'

type CreateVerification = NonNullable<
  NonNullable<
    NonNullable<
      NonNullable<BetterAuthOptions['databaseHooks']>['verification']
    >['create']
  >['before']
>

/** The access token claim with the id of the OAuth consent it came from. */
export const CONSENT_CLAIM = 'taste_consent'

/**
 * Binds an authorization code to the consent it was issued under, as a
 * verification `create.before` hook. The provider copies a code's
 * `referenceId` to the refresh token, to every rotation of it and to
 * `consentClaim`. So whatever comes from a withdrawn consent stays tied to it,
 * even when the same client is approved again.
 */
export const bindCodeToConsent: CreateVerification = async (
  { value },
  context,
) => {
  const code = authorizationCode(value)
  if (!code) {
    return
  }
  const consent = await context?.context.adapter.findOne<{ id: string }>({
    model: 'oauthConsent',
    where: [
      { field: 'clientId', value: code.query.client_id },
      { field: 'userId', value: code.userId },
    ],
  })
  // Without a consent, it was withdrawn while the code was being issued.
  return consent
    ? { data: { value: JSON.stringify({ ...code, referenceId: consent.id }) } }
    : false
}

/**
 * Names the consent in each access token, and refuses to issue one when that
 * consent is gone. It runs for code exchanges and refreshes, before the
 * provider stores a new refresh token.
 */
export async function consentClaim({
  client,
  ctx,
  referenceId,
  user,
}: Pick<OAuthClaimExtensionInput, 'client' | 'ctx' | 'referenceId' | 'user'>) {
  const consent =
    referenceId && user
      ? await ctx.context.adapter.findOne({
          model: 'oauthConsent',
          where: [
            { field: 'id', value: referenceId },
            { field: 'clientId', value: client.clientId },
            { field: 'userId', value: user.id },
          ],
        })
      : null
  if (!consent) {
    throw new APIError('BAD_REQUEST', {
      error: 'invalid_grant',
      error_description: 'consent withdrawn',
    })
  }
  return { [CONSENT_CLAIM]: referenceId }
}

/** The stored value of an OAuth code, or null for any other verification. */
function authorizationCode(value: string) {
  try {
    const parsed = JSON.parse(value) as {
      query: { client_id: string }
      type?: string
      userId: string
    } | null
    return parsed?.type === 'authorization_code' ? parsed : null
  } catch {
    return null
  }
}
