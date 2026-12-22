import { createHash, randomBytes } from 'node:crypto'
import type { Browser, WebApp, WebFixtures } from '@e2e-dev/web'
import { test } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { expect } from 'e2e'
import { z } from 'zod'

type Fixtures = TestFixtures & WebFixtures

const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1),
})

const registeredClients = new Map<string, Agent>()

async function register({ app }: { app: WebApp }, writes = false) {
  const key = `${app.baseUrl}:${writes ? 'write' : 'read'}`
  const existing = registeredClients.get(key)
  if (existing) {
    return existing
  }
  const suffix = randomBytes(8).toString('hex')
  const name = `Settings test agent ${suffix}`
  const callback = `/e2e/settings-oauth-${suffix}`
  const redirectUri = app.baseUrl + callback
  const scope = writes
    ? 'mcp:read mcp:write offline_access'
    : 'mcp:read offline_access'
  const response = await fetch(`${app.baseUrl}/api/auth/oauth2/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: name,
      redirect_uris: [redirectUri],
      scope,
      token_endpoint_auth_method: 'none',
    }),
  })
  expect(response.status).toBe(201)
  const { client_id: clientId } = expect(await response.json()).toMatchSchema(
    z.object({ client_id: z.string().min(1) }),
  )
  const agent = { callback, clientId, name, redirectUri, scope, writes }
  registeredClients.set(key, agent)
  return agent
}

interface Agent {
  callback: string
  clientId: string
  name: string
  redirectUri: string
  scope: string
  writes: boolean
}

async function waitForHydration(browser: Browser, selector: string) {
  await expect
    .poll(() =>
      browser.evaluate(sel => {
        const node = document.querySelector(sel)
        return (
          node !== null &&
          Object.keys(node).some(key => key.startsWith('__reactProps$'))
        )
      }, selector),
    )
    .toBe(true)
}

async function approve(
  { app, browser, screen }: Pick<Fixtures, 'app' | 'browser' | 'screen'>,
  agent: Agent,
) {
  const verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(16).toString('base64url')
  const resource = `${app.baseUrl}/mcp`
  const query = new URLSearchParams({
    client_id: agent.clientId,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    redirect_uri: agent.redirectUri,
    resource,
    response_type: 'code',
    scope: agent.scope,
    state,
  })
  let received: URL | undefined
  const routePattern = `**${agent.callback}**`
  await browser.route(routePattern, async route => {
    received = new URL(route.request.url)
    await route.fulfill({
      body: 'Authorization complete.',
      contentType: 'text/plain',
    })
  })
  try {
    await app.open(`/api/auth/oauth2/authorize?${query}`)
    await screen
      .getByRole(
        'button',
        agent.writes ? 'Allow read and write access' : 'Allow read access',
      )
      .tap()
    await expect.poll(() => received?.searchParams.get('state')).toBe(state)
  } finally {
    await browser.unroute(routePattern)
  }

  const response = await fetch(`${app.baseUrl}/api/auth/oauth2/token`, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: agent.clientId,
      code: received?.searchParams.get('code') ?? '',
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: agent.redirectUri,
      resource,
    }),
  })
  expect(response.status).toBe(200)
  const tokens = expect(await response.json()).toMatchSchema(tokenSchema)
  return { ...tokens, expiresAt: Date.now() + tokens.expires_in * 1000 }
}

function agentRow(screen: Fixtures['screen'], agent: Agent) {
  return screen.getByRole('listitem').filter({
    has: screen.getByText(agent.name, { exact: true }),
  })
}

async function disconnect(
  { app, browser, screen }: Pick<Fixtures, 'app' | 'browser' | 'screen'>,
  agent: Agent,
) {
  await app.open('/settings')
  await waitForHydration(browser, 'button[aria-label^="Disconnect "]')
  await screen.getByRole('button', `Disconnect ${agent.name}`).tap()
  const confirm = screen.getByRole('alertdialog', `Disconnect ${agent.name}?`)
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', 'Disconnect').tap()
  await expect(agentRow(screen, agent)).toHaveCount(0)
}

function listTools(app: WebApp, token?: string) {
  const headers = new Headers({
    accept: 'application/json, text/event-stream',
    'content-type': 'application/json',
  })
  if (token) {
    headers.set('authorization', `Bearer ${token}`)
  }
  return fetch(`${app.baseUrl}/mcp`, {
    body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/list' }),
    headers,
    method: 'POST',
  })
}

async function toolNames(response: Response) {
  expect(response.status).toBe(200)
  const text = await response.text()
  const json = response.headers.get('content-type')?.includes('event-stream')
    ? text
        .split('\n')
        .find(line => line.startsWith('data:'))
        ?.slice(5)
    : text
  const { result } = expect(JSON.parse(json ?? 'null')).toMatchSchema(
    z.object({
      result: z.object({ tools: z.array(z.object({ name: z.string() })) }),
    }),
  )
  return result.tools.map(tool => tool.name)
}

async function recordClipboard(browser: Browser) {
  await browser.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: (url: string) => {
        document.documentElement.dataset.copiedMcpUrl = url
        return Promise.resolve()
      },
    })
    return null
  })
}

test.describe('Settings and connected MCP agents', () => {
  test('MCP access rejects anonymous requests and grants tools by consent scope', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    const reader = await register({ app })
    const writer = await register({ app }, true)
    const read = await approve({ app, browser, screen }, reader)
    const write = await approve({ app, browser, screen }, writer)

    expect((await listTools(app)).status).toBe(401)
    const readTools = await toolNames(await listTools(app, read.access_token))
    expect(readTools).toContain('search_items')
    expect(readTools).not.toContain('save_item')
    expect(await toolNames(await listTools(app, write.access_token))).toContain(
      'save_item',
    )

    await disconnect({ app, browser, screen }, reader)
    await disconnect({ app, browser, screen }, writer)
  })

  test('the header opens a desktop drawer or mobile sheet and reload opens a page', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    const checkDrawer = async (width: number, direction: 'right' | 'down') => {
      await browser.setViewport({ width, height: 844 })
      await app.open('/inbox')
      await waitForHydration(browser, 'header a[href="/settings"]')
      await screen.getByRole('link', 'Settings').tap()
      await expect(browser).toHaveURL('/settings')
      const drawer = screen.getByRole('dialog', 'Settings')
      await expect(drawer).toHaveAttribute('data-swipe-direction', direction)
      await expect(drawer.getByRole('heading', 'Agents')).toBeVisible()
      await browser.reload()
      await expect(
        screen.getByRole('main').getByRole('heading', 'Settings'),
      ).toBeVisible()
      await expect(screen.getByRole('heading', 'Agents')).toBeVisible()
      await expect(drawer).toHaveCount(0)
    }
    await checkDrawer(1280, 'right')
    await checkDrawer(390, 'down')
  })

  test('a visitor cannot open the Settings drawer or page', async ({
    app,
    screen,
  }) => {
    await app.open('/?settings=true')
    await expect(screen.getByRole('link', 'Settings')).toHaveCount(0)
    await expect(screen.getByRole('dialog', 'Settings')).toHaveCount(0)
    await app.open('/settings')
    await expect(screen.getByRole('heading', 'Page not found')).toBeVisible()
  })

  test('Settings shows the copyable MCP URL and setup steps with no agents', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    await app.open('/settings')
    await waitForHydration(browser, 'button[aria-label="Copy MCP URL"]')
    await recordClipboard(browser)
    const url = `${app.baseUrl}/mcp`
    await screen.getByRole('button', 'Copy MCP URL').tap()

    await expect(screen.getByText('No agents connected yet.')).toBeVisible()
    await expect(screen.getByLabel('MCP URL')).toHaveValue(url)
    await expect(
      screen.getByText('MCP URL copied.', { exact: true }),
    ).toBeVisible()
    expect(
      await browser.evaluate(
        () => document.documentElement.dataset.copiedMcpUrl ?? null,
      ),
    ).toBe(url)
    await Promise.all(
      ['Claude', 'ChatGPT', 'Codex'].map(client =>
        expect(screen.getByText(client, { exact: true })).toBeVisible(),
      ),
    )
  })

  test('approval adds a Pending agent', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    const agent = await register({ app })
    await approve({ app, browser, screen }, agent)
    await app.open('/settings')

    await expect(agentRow(screen, agent).getByText('Pending')).toBeVisible()
    await disconnect({ app, browser, screen }, agent)
  })

  test('the first MCP call marks the agent Connected and records its last use', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    const agent = await register({ app })
    const tokens = await approve({ app, browser, screen }, agent)

    await toolNames(await listTools(app, tokens.access_token))
    await app.open('/settings')
    const row = agentRow(screen, agent)
    await expect(row.getByText('Connected')).toBeVisible()
    await expect(row).toContainText('Last used')
    await disconnect({ app, browser, screen }, agent)
  })

  test('disconnect rejects an unexpired access token and its refresh token', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    const agent = await register({ app })
    const tokens = await approve({ app, browser, screen }, agent)
    expect((await listTools(app, tokens.access_token)).status).toBe(200)

    await disconnect({ app, browser, screen }, agent)
    expect(tokens.expiresAt).toBeGreaterThan(Date.now())
    expect((await listTools(app, tokens.access_token)).status).toBe(401)
    const refresh = await fetch(`${app.baseUrl}/api/auth/oauth2/token`, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: agent.clientId,
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
        resource: `${app.baseUrl}/mcp`,
      }),
    })
    expect(refresh.status).toBe(400)
    expect(await refresh.json()).toMatchSchema(
      z.object({ error: z.literal('invalid_grant') }),
    )
  })

  test('disconnecting one agent leaves another connected', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    const first = await register({ app })
    const other = await register({ app }, true)
    await approve({ app, browser, screen }, first)
    const otherTokens = await approve({ app, browser, screen }, other)
    await toolNames(await listTools(app, otherTokens.access_token))

    await disconnect({ app, browser, screen }, first)
    expect(
      await toolNames(await listTools(app, otherTokens.access_token)),
    ).toContain('search_items')
    await expect(agentRow(screen, other).getByText('Connected')).toBeVisible()
    await disconnect({ app, browser, screen }, other)
  })

  test('the same client can reconnect through consent', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    const agent = await register({ app })
    await approve({ app, browser, screen }, agent)
    await disconnect({ app, browser, screen }, agent)

    const tokens = await approve({ app, browser, screen }, agent)
    await app.open('/settings')
    await expect(agentRow(screen, agent).getByText('Pending')).toBeVisible()
    expect(
      await toolNames(await listTools(app, tokens.access_token)),
    ).toContain('search_items')
    await browser.reload()
    await expect(agentRow(screen, agent).getByText('Connected')).toBeVisible()
    await disconnect({ app, browser, screen }, agent)
  })
})
