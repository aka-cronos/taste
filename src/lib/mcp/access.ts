import {
  createDpopReplayStore,
  enforceDpopBinding,
  parseAccessTokenAuthorization,
  verifyJwsAccessToken,
} from 'better-auth/oauth2'
import { isOwnerEmail } from '@/lib/auth/owner'
import type { getAuth } from '@/lib/auth/server'
import { CONSENT_CLAIM, findConsent } from '@/lib/mcp/access-binding'
import { agentUsage } from '@/lib/mcp/usage'

type Auth = ReturnType<typeof getAuth>
type AuthContext = Awaited<Auth['$context']>

/** What the access checks need from Better Auth. */
export interface McpAuth {
  $context: Promise<{
    adapter: Pick<AuthContext['adapter'], 'findOne'>
    internalAdapter: AuthContext['internalAdapter']
  }>
  api: Pick<Auth['api'], 'getJwks'>
  options: { baseURL?: unknown }
}

/** What an authorized MCP call may do. */
export interface McpAccess {
  canWrite: boolean
}

/** An authorized request, whose approval may be withdrawn before it runs. */
export interface CheckedMcpAccess extends McpAccess {
  /**
   * Checks the owner, the client and the approval again as they are now. It
   * keeps the verified credential: a DPoP proof is accepted only once.
   */
  recheck: () => Promise<McpAccess | Response>
}

export type CheckMcpAccess = (
  request: Request,
) => Promise<CheckedMcpAccess | Response>

/** Who a verified credential speaks for, whatever kind it is. */
interface Credential {
  clientId: string
  /** The approval it was issued under; an earlier one no longer counts. */
  consentId: string
  scopes: string[]
  userId: string
}

/**
 * Checks who may use the MCP server: the owner's access, or the ready 401 or
 * 403 response. A credential adapter verifies the request; every check after
 * it is the same for all credentials.
 */
export function createMcpAccess({
  auth,
  db,
  now = Date.now,
  ownerEmail,
}: {
  auth: McpAuth
  db: D1Database
  now?: () => number
  ownerEmail: string
}): CheckMcpAccess {
  const { baseURL } = auth.options
  if (typeof baseURL !== 'string') {
    throw new Error('MCP requires a resolved authorization origin.')
  }
  return async request => {
    const credential = await oauthCredential(auth, baseURL, request)
    if (!credential) {
      return unauthorized(baseURL)
    }
    if (!credential.scopes.includes('mcp:read')) {
      return readScopeRequired()
    }
    const recheck = async () => {
      const { adapter, internalAdapter } = await auth.$context
      const [user, client, consent] = await Promise.all([
        internalAdapter.findUserById(credential.userId),
        adapter.findOne<{ disabled?: boolean | null }>({
          model: 'oauthClient',
          where: [{ field: 'clientId', value: credential.clientId }],
        }),
        findConsent(adapter, credential),
      ])
      if (!isOwnerEmail(user?.email, ownerEmail)) {
        return Response.json(
          { error: 'Owner access required.' },
          { status: 403 },
        )
      }
      if (!client || client.disabled || !consent) {
        return unauthorized(baseURL)
      }
      const allows = (scope: string) =>
        credential.scopes.includes(scope) && consent.scopes.includes(scope)
      if (!allows('mcp:read')) {
        return readScopeRequired()
      }
      return { canWrite: allows('mcp:write') }
    }
    const access = await recheck()
    if (access instanceof Response) {
      return access
    }
    await agentUsage(db).record(credential.consentId, now())
    return { ...access, recheck }
  }
}

/** The OAuth access token of a request, or null when it is not valid here. */
async function oauthCredential(
  auth: McpAuth,
  baseURL: string,
  request: Request,
): Promise<Credential | null> {
  try {
    const authorization = parseAccessTokenAuthorization(
      request.headers.get('authorization'),
    )
    if (!authorization?.token || authorization.scheme === 'Unknown') {
      return null
    }
    const claims = await verifyJwsAccessToken(authorization.token, {
      jwksFetch: () => auth.api.getJwks(),
      verifyOptions: {
        audience: new URL('/mcp', baseURL).href,
        issuer: new URL('/api/auth', baseURL).href,
        requiredClaims: ['exp', 'sub', 'azp'],
      },
    })
    await enforceDpopBinding({
      authorization,
      method: request.method,
      payload: claims,
      proofJwt: request.headers.get('dpop'),
      replayStore: createDpopReplayStore((await auth.$context).internalAdapter),
      url: request.url,
    })
    const { azp, [CONSENT_CLAIM]: consentId, scope, sub } = claims
    if (typeof azp !== 'string' || typeof consentId !== 'string' || !sub) {
      return null
    }
    return {
      clientId: azp,
      consentId,
      scopes: typeof scope === 'string' ? scope.split(' ') : [],
      userId: sub,
    }
  } catch {
    return null
  }
}

/** A 401 that tells the client where to start the OAuth flow. */
function unauthorized(baseURL: string) {
  const metadata = new URL('/.well-known/oauth-protected-resource/mcp', baseURL)
    .href
  return Response.json(
    {
      error: {
        code: -32_000,
        message: 'A valid owner access token is required.',
      },
      id: null,
      jsonrpc: '2.0',
    },
    {
      headers: {
        'WWW-Authenticate': `Bearer resource_metadata="${metadata}", scope="mcp:read mcp:write"`,
      },
      status: 401,
    },
  )
}

function readScopeRequired() {
  return Response.json(
    { error: 'Read scope required.' },
    {
      headers: {
        'WWW-Authenticate':
          'Bearer error="insufficient_scope", scope="mcp:read"',
      },
      status: 403,
    },
  )
}
