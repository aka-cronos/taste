import { createHash, randomBytes } from 'node:crypto'
import type { Browser, WebApp } from '@e2e-dev/web'
import type { Screen } from 'e2e'
import { expect } from 'e2e'
import { z } from 'zod'
import { waitForHydration } from './hydration'
import { inboxWriterTest } from './inbox'
import { executeLocalSql } from './local-sql'

const toolResponseSchema = z.object({
  result: z
    .object({
      content: z.array(z.object({ text: z.string() })),
      isError: z.boolean().optional(),
    })
    .optional(),
})

const toolListResponseSchema = z.object({
  result: z
    .object({ tools: z.array(z.object({ name: z.string() })) })
    .optional(),
})

// The client's redirect target. It serves nothing: the route below answers it
// so the browser never leaves the app's origin, and hands over the code.
const CALLBACK_PATH = '/e2e/oauth-callback'

/** A dynamically registered OAuth client. */
export interface McpClient {
  clientId: string
  name: string
}

// Auth limits registrations and token requests per minute, and local requests
// all count as one caller. So each worker keeps its clients and the last access
// token of each here, for all its test files.
const clients = new Map<string, McpClient>()
const lastAccess = new Map<string, { scope: string; token: string }>()

/**
 * Clears rate-limit buckets and stale E2E OAuth clients from earlier runs on
 * different ephemeral ports, then pre-registers each shared MCP client role
 * once so parallel workers reuse them without hitting the registration limit
 * (#163).
 */
export async function prepareMcpClients(app: WebApp, roles: readonly string[]) {
  const redirectUris = JSON.stringify([`${app.baseUrl}${CALLBACK_PATH}`])
  await executeLocalSql(app, 'DELETE FROM rateLimit;')
  await executeLocalSql(
    app,
    `DELETE FROM oauthClient WHERE name LIKE 'e2e MCP client %' AND redirectUris != '${redirectUris}';`,
  )
  for (const role of roles) {
    // biome-ignore lint/performance/noAwaitInLoops: pre-register clients serially within the registration rate limit
    await mcpClient(app, role)
  }
}

/**
 * The worker's MCP client for `role`, registered on first use. It may ask for
 * any scope: each authorization picks its own. Flows share the default role;
 * add another only for a flow that needs a second client.
 */
export async function mcpClient(
  app: WebApp,
  role = 'shared',
): Promise<McpClient> {
  const key = `${app.baseUrl} ${role}`
  const known = clients.get(key)
  if (known) {
    return known
  }
  const name = `e2e MCP client ${role}`
  const redirectUris = JSON.stringify([`${app.baseUrl}${CALLBACK_PATH}`])
  const existing = await executeLocalSql(
    app,
    `SELECT clientId, name FROM oauthClient WHERE name = '${name}' AND redirectUris = '${redirectUris}' LIMIT 1;`,
  )
  const existingId = existing[0]?.clientId
  if (typeof existingId === 'string' && existingId.length > 0) {
    const client = { clientId: existingId, name }
    clients.set(key, client)
    return client
  }
  const registration = await fetch(`${app.baseUrl}/api/auth/oauth2/register`, {
    body: JSON.stringify({
      client_name: name,
      redirect_uris: [`${app.baseUrl}${CALLBACK_PATH}`],
      scope: 'mcp:read mcp:write offline_access',
      token_endpoint_auth_method: 'none',
    }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  })
  expect(registration.status).toBe(201)
  const { client_id: clientId } = z
    .object({ client_id: z.string() })
    .parse(await registration.json())
  const client = { clientId, name }
  clients.set(key, client)
  return client
}

/**
 * Prepares an MCP client's authorization request with PKCE. Open
 * `authorizeUrl` and approve the consent page, then `receiveCode` waits for
 * the redirect, checks its state and returns the authorization code.
 */
export async function startAuthorization(
  { app, browser }: { app: WebApp; browser: Browser },
  scope: string,
  client?: McpClient,
) {
  const origin = app.baseUrl
  const redirectUri = `${origin}${CALLBACK_PATH}`
  const { clientId } = client ?? (await mcpClient(app))
  // A new approval can change what the client's earlier tokens may do.
  lastAccess.delete(clientId)

  const verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(16).toString('base64url')
  const callbackRoute = `**${CALLBACK_PATH}**`
  let callback: URL | undefined
  await browser.route(callbackRoute, async route => {
    callback = new URL(route.request.url)
    await route.fulfill({ body: 'Connected.', contentType: 'text/plain' })
  })
  const query = new URLSearchParams({
    client_id: clientId,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    // Shows the consent page even when the client was approved before.
    prompt: 'consent',
    redirect_uri: redirectUri,
    resource: `${origin}/mcp`,
    response_type: 'code',
    scope,
    state,
  })
  return {
    authorizeUrl: `${origin}/api/auth/oauth2/authorize?${query}`,
    clientId,
    receiveCode: async () => {
      await expect.poll(() => callback?.searchParams.get('code')).toBeTruthy()
      expect(callback?.searchParams.get('state')).toBe(state)
      await browser.unroute(callbackRoute)
      return callback?.searchParams.get('code') ?? ''
    },
    redirectUri,
    verifier,
  }
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
})

/**
 * Connects an MCP client the way a real one does, as the signed-in owner:
 * authorization with PKCE, approval on the consent page, and the code
 * exchange. Needs a test restored with the `owner` session.
 */
export async function connectMcpClient(
  { app, browser, screen }: { app: WebApp; browser: Browser; screen: Screen },
  scope: string,
  client?: McpClient,
) {
  const origin = app.baseUrl
  const { authorizeUrl, clientId, receiveCode, redirectUri, verifier } =
    await startAuthorization({ app, browser }, scope, client)
  await app.open(authorizeUrl)
  await screen
    .getByRole(
      'button',
      scope.includes('mcp:write')
        ? 'Allow read and write access'
        : 'Allow read access',
    )
    .tap()
  const code = await receiveCode()

  const response = await fetch(`${origin}/api/auth/oauth2/token`, {
    body: new URLSearchParams({
      client_id: clientId,
      code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      resource: `${origin}/mcp`,
    }),
    method: 'POST',
  })
  expect(response.status).toBe(200)
  const tokens = expect(await response.json()).toMatchSchema(tokenSchema)
  return {
    accessToken: tokens.access_token,
    expiresAt: Date.now() + tokens.expires_in * 1000,
    refreshToken: tokens.refresh_token,
  }
}

/**
 * An access token for the worker's MCP client for `role`. Reuses the last one
 * while it has the same scope and `/mcp` still accepts it; otherwise the
 * client goes through approval again, which replaces what its earlier tokens
 * may do. A test that needs two scopes at once uses a client for each.
 */
export async function mcpAccessToken(
  ui: { app: WebApp; browser: Browser; screen: Screen },
  scope = 'mcp:read mcp:write',
  role?: string,
) {
  const client = await mcpClient(ui.app, role)
  const last = lastAccess.get(client.clientId)
  if (last?.scope === scope) {
    const { token } = last
    const { status } = await callTool(ui.app, token, 'list_tags')
    if (status === 200) {
      return token
    }
  }
  const { accessToken } = await connectMcpClient(ui, scope, client)
  lastAccess.set(client.clientId, { scope, token: accessToken })
  return accessToken
}

/**
 * Disconnects the owner's approved agents, or only `client`, through the same
 * server functions Settings calls. Leaves the browser on Settings.
 */
export async function disconnectAgents(
  { app, browser }: { app: WebApp; browser: Browser },
  client?: McpClient,
) {
  await app.open('/settings')
  await browser.evaluate(async name => {
    const modulePath = '/src/lib/mcp/agents-server.ts'
    const { disconnectAgent, getAgents } = await import(modulePath)
    const agents: { id: string; name: string }[] = await getAgents()
    await Promise.all(
      agents
        .filter(agent => name === null || agent.name === name)
        .map(({ id }) => disconnectAgent({ data: { id } })),
    )
    return null
  }, client?.name ?? null)
}

/** The agent's row in the Settings list. */
export function agentRow(screen: Screen, agent: McpClient) {
  return screen.getByRole('listitem').filter({
    has: screen.getByText(agent.name, { exact: true }),
  })
}

/** Disconnects one agent as the owner does, with the button in Settings. */
export async function disconnect(
  { app, browser, screen }: { app: WebApp; browser: Browser; screen: Screen },
  agent: McpClient,
) {
  const label = `Disconnect ${agent.name}`
  await app.open('/settings')
  await waitForHydration(browser, `button[aria-label="${label}"]`)
  await screen.getByRole('button', label).tap()
  const confirm = screen.getByRole('alertdialog', `${label}?`)
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', 'Disconnect').tap()
  // The open dialog hides the page behind it, so the row looks gone until then.
  await expect(confirm).toHaveCount(0)
  await expect(agentRow(screen, agent)).toHaveCount(0)
}

/** Asks for new tokens with a refresh token, and returns the raw answer. */
export function refreshTokens(
  app: WebApp,
  client: McpClient,
  refreshToken: string,
) {
  return fetch(`${app.baseUrl}/api/auth/oauth2/token`, {
    body: new URLSearchParams({
      client_id: client.clientId,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      resource: `${app.baseUrl}/mcp`,
    }),
    method: 'POST',
  })
}

/** Checks that `/mcp` and the token endpoint both reject a client's tokens. */
export async function expectRevoked(
  app: WebApp,
  client: McpClient,
  tokens: { accessToken: string; refreshToken: string },
) {
  expect((await listTools(app, tokens.accessToken)).status).toBe(401)
  const refresh = await refreshTokens(app, client, tokens.refreshToken)
  expect(refresh.status).toBe(400)
  expect(await refresh.json()).toMatchSchema(
    z.object({ error: z.literal('invalid_grant') }),
  )
}

/**
 * A test that approves an MCP client. It shares the inbox lock with the inbox
 * writers. A test that also saves items builds on `inboxWriterTest`, which
 * holds the same lock.
 */
export const mcpClientTest = inboxWriterTest

/** Shared minimal schema for `save_item` tool replies. */
export const savedItemIdSchema = z.object({
  duplicate: z.boolean(),
  item: z.object({ id: z.string() }),
})

/** Sends one MCP request over the stateless HTTP transport. */
export async function callMcp(
  app: WebApp,
  accessToken: string | undefined,
  method: string,
  params: Record<string, unknown> = {},
): Promise<{ body: unknown; status: number }> {
  const response = await fetch(`${app.baseUrl}/mcp`, {
    body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }),
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    method: 'POST',
  })
  // The transport answers with JSON or a one-message event stream.
  const text = await response.text()
  const json = response.headers.get('content-type')?.includes('event-stream')
    ? text
        .split('\n')
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice('data:'.length))
        .join('')
    : text
  return { body: JSON.parse(json), status: response.status }
}

/** Calls one MCP tool. */
export async function callTool(
  app: WebApp,
  accessToken: string,
  name: string,
  args: Record<string, unknown> = {},
) {
  const { body, status } = await callMcp(app, accessToken, 'tools/call', {
    arguments: args,
    name,
  })
  return { body: toolResponseSchema.parse(body), status }
}

/** The status of `tools/list` and the tool names it returns; none on an error. */
export async function listTools(app: WebApp, accessToken?: string) {
  const { body, status } = await callMcp(app, accessToken, 'tools/list')
  const { result } = toolListResponseSchema.parse(body)
  return { names: result?.tools.map(tool => tool.name) ?? [], status }
}

/** Checks that a tool call succeeded and returns its parsed JSON text. */
export function toolData(reply: Awaited<ReturnType<typeof callTool>>): unknown {
  expect(reply.status).toBe(200)
  expect(reply.body.result?.isError).toBeFalsy()
  return JSON.parse(
    expect(reply.body.result?.content[0]?.text).toMatchSchema(z.string()),
  )
}
