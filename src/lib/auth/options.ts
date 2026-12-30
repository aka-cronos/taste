import '@tanstack/react-start/server-only'
import { mcp } from '@better-auth/mcp'
import type { BetterAuthOptions } from 'better-auth'
import { resolveDynamicBaseURL } from 'better-auth'
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from 'better-auth/api'
import { jwt, oAuthProxy } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { isLocalAuthURL } from '@/lib/auth/local'
import {
  isOwnerEmail,
  NOT_AUTHORIZED,
  NOT_AUTHORIZED_MESSAGE,
} from '@/lib/auth/owner'
import { testLoginPlugins } from '@/lib/auth/test-login'
import { bindCodeToConsent, consentClaim } from '@/lib/mcp/access-binding'

const PREVIEW_HOST = /^(?:\*-)?[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/u
// Exact loopback host and port; `localhost.evil.example` and the like fall back.
const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1):\d{1,5}$/u

export type AuthEnv = Pick<
  Env,
  | 'BETTER_AUTH_SECRET'
  | 'BETTER_AUTH_URL'
  | 'DB'
  | 'GOOGLE_CLIENT_ID'
  | 'GOOGLE_CLIENT_SECRET'
  | 'OWNER_EMAIL'
> &
  Partial<
    Record<keyof Pick<Env, 'OAUTH_PROXY_URL' | 'AUTH_PREVIEW_HOST'>, string> & {
      TEST_LOGIN_PASSWORD: string
    }
  >

export function createAuthOptions(env: AuthEnv, request?: Request) {
  const proxyUrl = env.OAUTH_PROXY_URL?.trim()
  const previewHost = env.AUTH_PREVIEW_HOST?.trim()
  if (Boolean(proxyUrl) !== Boolean(previewHost)) {
    throw new Error('Configure OAUTH_PROXY_URL and AUTH_PREVIEW_HOST together.')
  }
  if (proxyUrl && previewHost) {
    const url = new URL(proxyUrl)
    if (
      url.protocol !== 'https:' ||
      url.origin !== proxyUrl ||
      !PREVIEW_HOST.test(previewHost)
    ) {
      throw new Error(
        'Use an HTTPS proxy origin and a workers.dev Preview host pattern.',
      )
    }
    const dynamicBaseURL = {
      allowedHosts: [url.host, previewHost],
      protocol: 'https' as const,
    }
    const origin = request
      ? resolveDynamicBaseURL(dynamicBaseURL, request, '')
      : undefined
    const requestEnv = origin ? { ...env, BETTER_AUTH_URL: origin } : env
    return {
      ...baseAuthOptions(requestEnv),
      baseURL: origin ?? dynamicBaseURL,
      plugins: [
        ...mcpPlugins(requestEnv),
        oAuthProxy({ productionURL: proxyUrl, secret: env.BETTER_AUTH_SECRET }),
        tanstackStartCookies(),
      ],
    } satisfies BetterAuthOptions
  }
  if (request && isLocalAuthURL(env.BETTER_AUTH_URL)) {
    return baseAuthOptions({
      ...env,
      BETTER_AUTH_URL: loopbackOrigin(request, env.BETTER_AUTH_URL),
    })
  }
  return baseAuthOptions(env)
}

/**
 * The request's own origin when it is served on a loopback host and port, so
 * any local port can sign in; any other host gets `fallback`.
 */
function loopbackOrigin(request: Request, fallback: string) {
  const host = request.headers.get('host') ?? new URL(request.url).host
  return LOOPBACK_HOST.test(host) ? `http://${host}` : fallback
}

function baseAuthOptions(env: AuthEnv) {
  return {
    advanced: {
      // Better Auth checks the schema once per instance, and auth is built per
      // request. `ensureAuthSchema` already checks it, once per isolate.
      database: { validateSchema: false },
      ipAddress: {
        // Cloudflare sets `cf-connecting-ip` and clients cannot forge it there.
        // Locally any client can, so no header is trusted and requests share
        // one rate limit bucket per path (the test login's cap included).
        ipAddressHeaders: isLocalAuthURL(env.BETTER_AUTH_URL)
          ? []
          : ['cf-connecting-ip'],
      },
    },
    appName: 'Taste',
    basePath: '/api/auth',
    baseURL: env.BETTER_AUTH_URL,
    database: env.DB,
    disabledPaths: ['/token'],
    hooks: {
      before: createAuthMiddleware(async ctx => {
        if (
          ctx.path === '/oauth2/authorize' ||
          ctx.path === '/oauth2/consent'
        ) {
          const session = await getSessionFromCtx(ctx, {
            disableCookieCache: true,
          })
          if (session && !isOwnerEmail(session.user.email, env.OWNER_EMAIL)) {
            throw new APIError('FORBIDDEN', { message: NOT_AUTHORIZED_MESSAGE })
          }
        }
        // Also runs when the consent screen or a sign-in resumes authorizing.
        if (ctx.path === '/oauth2/authorize') {
          return { context: { context: bindCodeToConsent(ctx.context) } }
        }
        // Every token is for the MCP server, whether or not the client says so.
        if (ctx.path === '/oauth2/token' && ctx.body?.resource === undefined) {
          return { context: { body: { resource: mcpResource(env) } } }
        }
      }),
    },
    // Must stay last so it can set the cookies of the other plugins' responses.
    plugins: [
      ...mcpPlugins(env),
      ...testLoginPlugins(env),
      tanstackStartCookies(),
    ],
    rateLimit: { enabled: true, storage: 'database' },
    secret: env.BETTER_AUTH_SECRET,
    session: {
      // Reading the session from a signed cookie skips a D1 query on most
      // requests. Revocation takes effect within this window.
      cookieCache: { enabled: true, maxAge: 60 * 5 },
      // Keep the owner signed in for 30 days, refreshed daily while in use.
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
    },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        prompt: 'select_account',
      },
    },
    user: {
      // Runs before a user row is created and on every Google sign-in with the
      // fresh Google email, so any account other than the owner is turned away
      // without leaving a row behind.
      validateUserInfo: ({ user, source }) => {
        const verified = source.oauth?.profile?.email_verified
        if (verified === false || !isOwnerEmail(user.email, env.OWNER_EMAIL)) {
          return {
            error: NOT_AUTHORIZED,
            errorDescription: NOT_AUTHORIZED_MESSAGE,
          }
        }
      },
    },
  } satisfies BetterAuthOptions
}

function mcpResource(env: AuthEnv) {
  return new URL('/mcp', env.BETTER_AUTH_URL).href
}

function mcpPlugins(env: AuthEnv) {
  return [
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: 'infer',
      clientRegistrationDefaultScopes: [
        'mcp:read',
        'mcp:write',
        'offline_access',
      ],
      clientRegistrationRequirePKCE: true,
      consentPage: '/mcp/authorize',
      customAccessTokenClaims: ({ user }) => {
        if (!isOwnerEmail(user?.email, env.OWNER_EMAIL)) {
          throw new APIError('FORBIDDEN', { message: NOT_AUTHORIZED_MESSAGE })
        }
        return {}
      },
      extensions: [{ claims: { accessToken: consentClaim(env.DB) } }],
      grantTypes: ['authorization_code', 'refresh_token'],
      loginPage: '/mcp/authorize',
      rateLimit: { register: { max: 5, window: 60 } },
      resource: mcpResource(env),
      // Auth is built per request; without this each one would query D1 to
      // check that the resource row exists.
      resourceSeedScope: 'process',
      scopes: [
        'openid',
        'profile',
        'email',
        'offline_access',
        'mcp:read',
        'mcp:write',
      ],
    }),
  ]
}
