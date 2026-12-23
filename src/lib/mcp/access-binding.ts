import type { OAuthClaimExtensionInput } from '@better-auth/oauth-provider'
import type { AuthContext } from 'better-auth'
import { APIError } from 'better-auth/api'
import { z } from 'zod'
import type { Agent } from '@/lib/mcp/access-withdrawals'
import { agentWithdrawals } from '@/lib/mcp/access-withdrawals'

/** The access token claim with the id of the OAuth consent it came from. */
export const CONSENT_CLAIM = 'taste_consent'

const consentSchema = z.object({ id: z.string() })

type Adapter = Pick<AuthContext['adapter'], 'findOne'>

/** An agent's live consent: exactly `consentId`, or null once it is withdrawn. */
export function findConsent(
  adapter: Adapter,
  { clientId, consentId, userId }: Agent & { consentId: string },
) {
  return adapter.findOne<{ id: string; scopes: string[] }>({
    model: 'oauthConsent',
    where: [
      { field: 'id', value: consentId },
      { field: 'clientId', value: clientId },
      { field: 'userId', value: userId },
    ],
  })
}

/**
 * The context to run one `/oauth2/authorize` with, so that the code it issues
 * names the consent that allowed it. The provider does not say which one it
 * was, so this keeps the last one it read: reading it again when the code is
 * stored could find a later approval of the same client.
 *
 * The provider copies a code's `referenceId` to the refresh token, to every
 * rotation of it and to `consentClaim`. So whatever comes from a withdrawn
 * consent stays tied to it, even when the same client is approved again.
 */
export function bindCodeToConsent({
  adapter,
  internalAdapter,
}: Pick<AuthContext, 'adapter' | 'internalAdapter'>) {
  let consentId: string | undefined
  const findOne: AuthContext['adapter']['findOne'] = async <T>(
    query: Parameters<AuthContext['adapter']['findOne']>[0],
  ) => {
    const row = await adapter.findOne<T>(query)
    if (query.model === 'oauthConsent') {
      consentId = consentSchema.safeParse(row).data?.id
    }
    return row
  }
  const createVerificationValue: typeof internalAdapter.createVerificationValue =
    async data => {
      // Without a consent there is nothing to bind to, so no code is issued.
      if (!consentId) {
        return null
      }
      const code = { ...JSON.parse(data.value), referenceId: consentId }
      return await internalAdapter.createVerificationValue({
        ...data,
        value: JSON.stringify(code),
      })
    }
  return {
    adapter: { ...adapter, findOne },
    internalAdapter: { ...internalAdapter, createVerificationValue },
  }
}

/**
 * Names the consent in an access token, and refuses to issue one when that
 * consent is gone. The provider calls it for code exchanges and refreshes that
 * target a resource, before it stores a new refresh token; without a resource
 * it would skip it, so the token endpoint's hook in `options.ts` adds one.
 */
export function consentClaim(db: D1Database) {
  return async ({
    client: { clientId },
    ctx,
    referenceId,
    user,
  }: Pick<
    OAuthClaimExtensionInput,
    'client' | 'ctx' | 'referenceId' | 'user'
  >) => {
    const { adapter } = ctx.context
    const agent = user && { clientId, userId: user.id }
    const consent =
      agent &&
      (typeof referenceId === 'string'
        ? await findConsent(adapter, { ...agent, consentId: referenceId })
        : await originalConsent(adapter, db, agent))
    if (!consent) {
      throw new APIError('BAD_REQUEST', {
        error: 'invalid_grant',
        error_description: 'consent withdrawn',
      })
    }
    return { [CONSENT_CLAIM]: consent.id }
  }
}

/**
 * The consent behind a code or refresh token issued before they named one:
 * the agent's current consent, as long as none was ever withdrawn. Their
 * rotations name none either, so they stop here for good after Disconnect.
 */
async function originalConsent(adapter: Adapter, db: D1Database, agent: Agent) {
  const consent = await adapter.findOne<{ id: string }>({
    model: 'oauthConsent',
    where: [
      { field: 'clientId', value: agent.clientId },
      { field: 'userId', value: agent.userId },
    ],
  })
  // Checked after reading the consent: Disconnect records the withdrawal
  // before it deletes one, so a later approval is never taken for this one.
  return (await agentWithdrawals(db).has(agent)) ? null : consent
}
