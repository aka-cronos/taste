import { createHash } from 'node:crypto'
import { expect } from 'vitest'
import { z } from 'zod'
import { createMcpAccess } from '@/lib/mcp/access'
import { connectedAgents } from '@/lib/mcp/agents'
import { handleMcp } from '@/lib/mcp/handler'
import { cookieHeader, createTestAuth } from '@/test/auth'
import { fakeBucket, fakeImages } from '@/test/items'
import { clientSchema, redirectSchema, tokensSchema } from '@/test/oauth'

export const ORIGIN = 'https://taste.example.com'
export const OWNER = 'owner@example.com'

const REDIRECT_URI = 'https://client.example.com/callback'
const CODE_VERIFIER = 'test-code-verifier-that-is-long-enough-for-pkce-12345'

type Mode = 'direct' | 'local' | 'preview'

const AUTH_URLS: Record<Mode, string> = {
  direct: ORIGIN,
  local: 'http://localhost:3000',
  preview: 'https://auth-taste.example.workers.dev',
}

type State = Awaited<ReturnType<typeof setup>>

/**
 * The MCP server over the app's real auth, with the owner signed in and one
 * registered client that is not approved yet.
 */
export async function setup(
  origin = ORIGIN,
  mode: Mode = 'direct',
  write = false,
) {
  const preview = mode === 'preview'
  const scope = write
    ? 'mcp:read mcp:write offline_access'
    : 'mcp:read offline_access'
  const bucket = fakeBucket()
  const { auth, db, signInWithGoogle, sqlite } = await createTestAuth({
    checkOrigin: true,
    env: {
      ...(preview
        ? {
            AUTH_PREVIEW_HOST: '*-taste.example.workers.dev',
            OAUTH_PROXY_URL: 'https://auth-taste.example.workers.dev',
          }
        : {}),
      BETTER_AUTH_URL: AUTH_URLS[mode],
    },
    origin,
  })
  const cookie = cookieHeader(await signInWithGoogle(OWNER))
  const headers = new Headers({ cookie, origin })
  const client = await registerClient(auth, origin, scope, 'Test MCP')
  const clock = { now: Date.now() }
  const mcpAccess = createMcpAccess({
    auth,
    db,
    now: () => clock.now,
    ownerEmail: OWNER,
  })
  const storage = { bucket, db, images: fakeImages() }
  const handle = (request: Request) => handleMcp(request, mcpAccess, storage)
  const agents = connectedAgents({ auth, db, headers })
  return {
    agents,
    auth,
    bucket,
    client,
    clock,
    db,
    handle,
    headers,
    mcpAccess,
    origin,
    scope,
    sqlite,
    storage,
  }
}

async function registerClient(
  auth: Awaited<ReturnType<typeof createTestAuth>>['auth'],
  origin: string,
  scope: string,
  client_name?: string,
) {
  const registration = await auth.handler(
    new Request(`${origin}/api/auth/oauth2/register`, {
      body: JSON.stringify({
        client_name,
        redirect_uris: [REDIRECT_URI],
        scope,
        token_endpoint_auth_method: 'none',
      }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    }),
  )
  expect(registration.status, await registration.clone().text()).toBe(201)
  return clientSchema.parse(await registration.json())
}

/** Parameters to add to a request, or to leave out when undefined. */
type Params = Record<string, string | undefined>

function searchParams(params: Params) {
  return new URLSearchParams(
    Object.entries(params).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  )
}

/**
 * Starts authorizing the state's client as the owner; returns where it is
 * sent: the consent screen, or its callback when it is already approved.
 */
export async function authorize(state: State, extraQuery: Params = {}) {
  const query = searchParams({
    client_id: state.client.client_id,
    code_challenge: createHash('sha256')
      .update(CODE_VERIFIER)
      .digest('base64url'),
    code_challenge_method: 'S256',
    redirect_uri: REDIRECT_URI,
    resource: `${state.origin}/mcp`,
    response_type: 'code',
    scope: state.scope,
    state: 'client-state',
    ...extraQuery,
  })
  const response = await state.auth.handler(
    new Request(`${state.origin}/api/auth/oauth2/authorize?${query}`, {
      headers: state.headers,
    }),
  )
  expect(response.status).toBe(302)
  return new URL(response.headers.get('location') ?? '', state.origin)
}

/** The request that exchanges the code in a callback URL. */
export function exchangeCode(
  state: State,
  callback: URL,
  extraBody: Params = {},
) {
  return state.auth.handler(
    new Request(`${state.origin}/api/auth/oauth2/token`, {
      body: searchParams({
        client_id: state.client.client_id,
        code: callback.searchParams.get('code') ?? '',
        code_verifier: CODE_VERIFIER,
        grant_type: 'authorization_code',
        redirect_uri: REDIRECT_URI,
        resource: `${state.origin}/mcp`,
        ...extraBody,
      }),
      method: 'POST',
    }),
  )
}

/** Approves the state's client as the owner; returns the exchange of its code. */
export async function approve(state: State, extraQuery: Params = {}) {
  const consent = await authorize(state, extraQuery)
  expect(consent.pathname).toBe('/mcp/authorize')
  expect(consent.searchParams.get('scope')).toBe(state.scope)
  // Consent goes through the handler, as the browser posts it with the
  // session cookie and its origin.
  const approval = await state.auth.handler(
    new Request(`${state.origin}/api/auth/oauth2/consent`, {
      body: JSON.stringify({
        accept: true,
        oauth_query: consent.search.slice(1),
      }),
      headers: new Headers({
        ...Object.fromEntries(state.headers),
        'content-type': 'application/json',
      }),
      method: 'POST',
    }),
  )
  expect(approval.status, await approval.clone().text()).toBe(200)
  const { url } = redirectSchema.parse(await approval.json())
  return (extraBody?: Params) => exchangeCode(state, new URL(url), extraBody)
}

/** Approves the state's client as the owner and exchanges its code. */
export async function tokenFor(state: State) {
  const exchange = await approve(state)
  const response = await exchange()
  expect(response.status, await response.clone().text()).toBe(200)
  return tokensSchema.parse(await response.json())
}

/** A JSON-RPC request to `/mcp`. */
export function rpc(
  token: string,
  method: string,
  params: { name?: string; arguments?: object } = {},
  origin = ORIGIN,
) {
  return new Request(`${origin}/mcp`, {
    body: JSON.stringify({
      id: 1,
      jsonrpc: '2.0',
      method,
      params: {
        ...params,
        _meta: {
          'io.modelcontextprotocol/clientCapabilities': {},
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        },
      },
    }),
    headers: {
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': method,
      ...(params.name ? { 'Mcp-Name': params.name } : {}),
    },
    method: 'POST',
  })
}

/** Registers another client of the same owner over the same database. */
export async function anotherAgent(state: State, client_name?: string) {
  return {
    ...state,
    client: await registerClient(state.auth, ORIGIN, state.scope, client_name),
  }
}

export const listTools = (state: State, token: string) =>
  state.handle(rpc(token, 'tools/list'))

/** Refreshes with a token; throws when the client was never given one. */
export function refresh(
  state: State,
  token: string | undefined,
  extraBody: Params = {},
) {
  if (!token) {
    throw new Error('Expected a refresh token.')
  }
  return state.auth.handler(
    new Request(`${ORIGIN}/api/auth/oauth2/token`, {
      body: searchParams({
        client_id: state.client.client_id,
        grant_type: 'refresh_token',
        refresh_token: token,
        resource: `${ORIGIN}/mcp`,
        ...extraBody,
      }),
      method: 'POST',
    }),
  )
}

export async function onlyAgent(state: State) {
  const [agent, ...others] = await state.agents.list()
  expect(others).toEqual([])
  if (!agent) {
    throw new Error('Expected one agent')
  }
  return agent
}

/** What a tool call answers with. */
export const toolResultSchema = z.object({
  content: z.array(z.object({ text: z.string() })),
  isError: z.boolean().optional(),
})

export const toolListSchema = z.object({
  tools: z.array(z.object({ name: z.string() })),
})

function resultIn<T extends z.ZodType>(body: unknown, schema: T): z.output<T> {
  const { error, result } = z
    .object({
      error: z.object({ message: z.string() }).optional(),
      result: z.unknown().optional(),
    })
    .parse(body)
  if (error) {
    throw new Error(error.message)
  }
  return schema.parse(result)
}

/**
 * The result in an MCP response with a JSON body, checked against `schema`.
 * Throws the message of a protocol error. An event stream fails: read the
 * previous protocol with `mcpResultByContentType`.
 */
export async function mcpResult<T extends z.ZodType>(
  response: Response,
  schema: T,
): Promise<z.output<T>> {
  return resultIn(await response.json(), schema)
}

/** The frame in which the MCP SDK writes an event stream's only message. */
const ONE_MESSAGE = /^event: message\ndata: (?<message>[^\n]+)\n\n$/u

/**
 * Like `mcpResult`, for the previous protocol, which may answer with a
 * one-message event stream. The body must be in the format that the
 * response's `Content-Type` declares, exactly as the server writes it: a
 * stream is one `ONE_MESSAGE` frame and JSON starts with its object. Anything
 * before, inside or after the message that is not part of it fails.
 */
export async function mcpResultByContentType<T extends z.ZodType>(
  response: Response,
  schema: T,
): Promise<z.output<T>> {
  const body = await response.text()
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    const message: unknown = JSON.parse(body)
    if (!body.startsWith('{')) {
      throw new Error('Expected the JSON body to start with an object')
    }
    return resultIn(message, schema)
  }
  const message = ONE_MESSAGE.exec(body)?.groups?.message
  if (!message) {
    throw new Error('Expected an event stream with exactly one message')
  }
  return resultIn(JSON.parse(message), schema)
}
