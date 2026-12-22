import type { Browser, WebApp, WebFixtures } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { expect } from 'e2e'
import { z } from 'zod'
import { test } from './support/inbox'
import type { McpClient } from './support/mcp'
import {
  connectMcpClient,
  disconnectAgents,
  mcpClient,
  mcpClientTest,
  noAgentsTest,
} from './support/mcp'

type Fixtures = TestFixtures & WebFixtures

const READ = 'mcp:read offline_access'
const WRITE = 'mcp:read mcp:write offline_access'

/**
 * Two agents that start disconnected and end disconnected, pass or fail. The
 * second is the client this worker's other flows use, to save a registration.
 */
const agentTest = mcpClientTest.extend<{
  firstAgent: McpClient
  otherAgent: McpClient
}>({
  firstAgent: async ({ app, browser }, use) => {
    await useDisconnected({ app, browser }, 'settings', use)
  },
  otherAgent: async ({ app, browser }, use) => {
    await useDisconnected({ app, browser }, 'shared', use)
  },
})

async function useDisconnected(
  ui: Pick<Fixtures, 'app' | 'browser'>,
  role: string,
  use: (client: McpClient) => Promise<void>,
) {
  const client = await mcpClient(ui.app, role)
  await disconnectAgents(ui, client)
  try {
    await use(client)
  } finally {
    await disconnectAgents(ui, client)
  }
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

function agentRow(screen: Fixtures['screen'], agent: McpClient) {
  return screen.getByRole('listitem').filter({
    has: screen.getByText(agent.name, { exact: true }),
  })
}

async function disconnect(
  { app, browser, screen }: Pick<Fixtures, 'app' | 'browser' | 'screen'>,
  agent: McpClient,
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
  agentTest(
    'MCP access rejects anonymous requests and grants tools by consent scope',
    {
      session: 'owner',
    },
    async ({ firstAgent, app, browser, otherAgent, screen }) => {
      const read = await connectMcpClient(
        { app, browser, screen },
        READ,
        firstAgent,
      )
      const write = await connectMcpClient(
        { app, browser, screen },
        WRITE,
        otherAgent,
      )

      expect((await listTools(app)).status).toBe(401)
      const readTools = await toolNames(await listTools(app, read.accessToken))
      expect(readTools).toContain('search_items')
      expect(readTools).not.toContain('save_item')
      expect(
        await toolNames(await listTools(app, write.accessToken)),
      ).toContain('save_item')
    },
  )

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

  noAgentsTest(
    'Settings shows the copyable MCP URL and setup steps with no agents',
    {
      session: 'owner',
    },
    async ({ app, browser, screen }) => {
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
    },
  )

  agentTest(
    'approval adds a Pending agent',
    {
      session: 'owner',
    },
    async ({ firstAgent, app, browser, screen }) => {
      await connectMcpClient({ app, browser, screen }, READ, firstAgent)
      await app.open('/settings')

      await expect(
        agentRow(screen, firstAgent).getByText('Pending'),
      ).toBeVisible()
    },
  )

  agentTest(
    'the first MCP call marks the agent Connected and records its last use',
    {
      session: 'owner',
    },
    async ({ firstAgent, app, browser, screen }) => {
      const tokens = await connectMcpClient(
        { app, browser, screen },
        READ,
        firstAgent,
      )

      await toolNames(await listTools(app, tokens.accessToken))
      await app.open('/settings')
      const row = agentRow(screen, firstAgent)
      await expect(row.getByText('Connected')).toBeVisible()
      await expect(row).toContainText('Last used')
    },
  )

  agentTest(
    'disconnect rejects an unexpired access token and its refresh token',
    {
      session: 'owner',
    },
    async ({ firstAgent, app, browser, screen }) => {
      const tokens = await connectMcpClient(
        { app, browser, screen },
        READ,
        firstAgent,
      )
      expect((await listTools(app, tokens.accessToken)).status).toBe(200)

      await disconnect({ app, browser, screen }, firstAgent)
      expect(tokens.refreshToken).toBeTruthy()
      expect(tokens.expiresAt).toBeGreaterThan(Date.now())
      expect((await listTools(app, tokens.accessToken)).status).toBe(401)
      const refresh = await fetch(`${app.baseUrl}/api/auth/oauth2/token`, {
        method: 'POST',
        body: new URLSearchParams({
          client_id: firstAgent.clientId,
          grant_type: 'refresh_token',
          refresh_token: tokens.refreshToken ?? '',
          resource: `${app.baseUrl}/mcp`,
        }),
      })
      expect(refresh.status).toBe(400)
      expect(await refresh.json()).toMatchSchema(
        z.object({ error: z.literal('invalid_grant') }),
      )
    },
  )

  agentTest(
    'disconnecting one agent leaves another connected',
    {
      session: 'owner',
    },
    async ({ firstAgent, app, browser, otherAgent, screen }) => {
      await connectMcpClient({ app, browser, screen }, READ, firstAgent)
      const otherTokens = await connectMcpClient(
        { app, browser, screen },
        WRITE,
        otherAgent,
      )
      await toolNames(await listTools(app, otherTokens.accessToken))

      await disconnect({ app, browser, screen }, firstAgent)
      expect(
        await toolNames(await listTools(app, otherTokens.accessToken)),
      ).toContain('search_items')
      await expect(
        agentRow(screen, otherAgent).getByText('Connected'),
      ).toBeVisible()
    },
  )

  agentTest(
    'the same client can reconnect through consent',
    {
      session: 'owner',
    },
    async ({ firstAgent, app, browser, screen }) => {
      await connectMcpClient({ app, browser, screen }, READ, firstAgent)
      await disconnect({ app, browser, screen }, firstAgent)

      const tokens = await connectMcpClient(
        { app, browser, screen },
        READ,
        firstAgent,
      )
      await app.open('/settings')
      await expect(
        agentRow(screen, firstAgent).getByText('Pending'),
      ).toBeVisible()
      expect(
        await toolNames(await listTools(app, tokens.accessToken)),
      ).toContain('search_items')
      await browser.reload()
      await expect(
        agentRow(screen, firstAgent).getByText('Connected'),
      ).toBeVisible()
    },
  )
})
