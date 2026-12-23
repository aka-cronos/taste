import { APIError } from 'better-auth/api'
import type { getAuth } from '@/lib/auth/server'
import { agentWithdrawals } from '@/lib/mcp/access-withdrawals'
import { agentUsage } from '@/lib/mcp/usage'

type Auth = ReturnType<typeof getAuth>

/** What managing agents needs from Better Auth. */
interface AgentsAuth {
  $context: Promise<{
    adapter: Pick<Awaited<Auth['$context']>['adapter'], 'deleteMany'>
  }>
  api: Pick<
    Auth['api'],
    'deleteOAuthConsent' | 'getOAuthClientPublic' | 'getOAuthConsents'
  >
}

/** An agent the owner approved. Times are Unix epoch milliseconds. */
export interface ConnectedAgent {
  approvedAt: number
  /** The id of its OAuth consent. */
  id: string
  /** Null until it first calls the MCP server. */
  lastUsedAt: number | null
  name: string
}

/**
 * The agents approved by the user whose session is in `headers`, one per
 * OAuth consent. Callers check that the user is the owner.
 */
export function connectedAgents({
  auth,
  db,
  headers,
}: {
  auth: AgentsAuth
  db: D1Database
  headers: Headers
}) {
  const usage = agentUsage(db)
  const clientName = async (clientId: string) => {
    try {
      const client = await auth.api.getOAuthClientPublic({
        headers,
        query: { client_id: clientId },
      })
      return client.client_name || clientId
    } catch (error) {
      // The endpoint hides disabled clients.
      if (error instanceof APIError && error.status === 'NOT_FOUND') {
        return clientId
      }
      throw error
    }
  }
  return {
    /**
     * Removes an agent's consent and tokens; it has to be approved again.
     * The consent goes last, so an agent whose removal failed halfway stays
     * listed and can be disconnected again.
     */
    disconnect: async (id: string) => {
      const consents = await auth.api.getOAuthConsents({ headers })
      const target = consents.find(consent => consent.id === id)
      if (!target) {
        return
      }
      const { clientId, userId } = target
      const { adapter } = await auth.$context
      const where = [
        { field: 'clientId', value: clientId },
        { field: 'userId', value: userId },
      ]
      // Access tokens reference the refresh token they came from.
      await adapter.deleteMany({ model: 'oauthAccessToken', where })
      await adapter.deleteMany({ model: 'oauthRefreshToken', where })
      await usage.forget(id)
      await agentWithdrawals(db).record({ clientId, userId })
      await auth.api.deleteOAuthConsent({ body: { id }, headers })
    },
    /** Every agent, the last approved first. */
    list: async (): Promise<ConnectedAgent[]> => {
      const [consents, lastUses] = await Promise.all([
        auth.api.getOAuthConsents({ headers }),
        usage.lastUses(),
      ])
      const agents = await Promise.all(
        consents.map(async ({ clientId, createdAt, id }) => ({
          approvedAt: new Date(createdAt).getTime(),
          id,
          lastUsedAt: lastUses.get(id) ?? null,
          name: await clientName(clientId),
        })),
      )
      return agents.sort((a, b) => b.approvedAt - a.approvedAt)
    },
  }
}
