import { randomUUID } from 'node:crypto'
import type { Browser, WebApp, WebFixtures } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { credentials, expect } from 'e2e'
import { z } from 'zod'
import {
  clientEntry,
  holdResponse,
  waitForHydration,
} from './support/hydration'
import { test } from './support/inbox'
import type { McpClient } from './support/mcp'
import {
  agentRow,
  connectMcpClient,
  disconnect,
  disconnectAgents,
  expectRevoked,
  listTools,
  mcpClient,
  refreshTokens,
} from './support/mcp'
import { ownedTest, waitForItemInteractivity } from './support/owned'
import { publishNote } from './support/publish-note'

type Ui = Pick<TestFixtures & WebFixtures, 'app' | 'browser' | 'screen'>

const READ = 'mcp:read offline_access'
const WRITE = 'mcp:read mcp:write offline_access'
const INBOX_LINK = /^Inbox,/u

const refreshedTokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
})

async function signIn({ app, browser, screen }: Ui) {
  await app.open('/test-login')
  await waitForHydration(browser, 'input[type="password"]')
  await screen
    .getByLabel('Test login password')
    .fill(credentials.user('owner').password)
  await screen.getByRole('button', 'Sign in as test owner').tap()
  await screen.getByRole('heading', 'Inbox').waitFor()
}

async function openWithoutHydration(browser: Browser, url: string) {
  let blockedScript = false
  await browser.route(clientEntry, async route => {
    await route.abort()
    blockedScript = true
  })
  try {
    await browser.goto(url, { waitUntil: 'domcontentloaded' })
    await expect.poll(() => blockedScript).toBe(true)
  } finally {
    await browser.unroute(clientEntry)
  }
}

async function waitForItemSettled({ browser, screen }: Ui) {
  await waitForItemInteractivity(browser)
  await expect(screen.getByPlaceholder('Loading…')).toBeHidden()
}

async function toolNames(app: WebApp, token: string) {
  const { names, status } = await listTools(app, token)
  expect(status).toBe(200)
  return names
}

const agentTest = test.extend<{
  firstAgent: McpClient
  otherAgent: McpClient
}>({
  firstAgent: async ({ app, browser }, use) => {
    await useDisconnected({ app, browser }, 'auth-a', use)
  },
  otherAgent: async ({ app, browser }, use) => {
    await useDisconnected({ app, browser }, 'auth-b', use)
  },
})

async function useDisconnected(
  ui: Pick<Ui, 'app' | 'browser'>,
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

test.describe('Authentication, Settings, and connected MCP agents', () => {
  test('rejects a wrong test-login password with 401 and creates no session', async ({
    app,
    browser,
    screen,
  }) => {
    await app.open('/test-login')
    const rejected = browser.waitForResponse('**/api/auth/test-login')
    await screen
      .getByLabel('Test login password')
      .fill('deliberately-wrong-password')
    await screen.getByRole('button', 'Sign in as test owner').tap()
    expect((await rejected).status).toBe(401)
    await expect(screen.getByRole('alert')).toContainText('Sign-in failed')
    expect(
      (await browser.cookies()).some(cookie =>
        cookie.name.includes('session_token'),
      ),
    ).toBe(false)
    await app.open('/inbox')
    await expect(screen.getByText('Page not found')).toBeVisible()
  })

  test('disables test-login before hydration and signs in cleanly afterwards', async ({
    app,
    browser,
    screen,
  }) => {
    const password = screen.getByLabel('Test login password')
    const submit = screen.getByRole('button', 'Sign in as test owner')
    await openWithoutHydration(
      browser,
      new URL('/test-login', app.baseUrl).href,
    )
    await expect(submit).toBeDisabled()
    await expect(password).toBeDisabled()
    await expect(browser.locator('form')).toHaveAttribute('method', 'post')
    await expect(browser.locator('form fieldset')).toHaveAttribute(
      'disabled',
      '',
    )

    await browser.reload()
    await expect(submit).toBeEnabled()
    await password.fill(credentials.user('owner').password)
    const login = { method: 'POST', url: '**/api/auth/test-login' }
    const { pending, release } = holdResponse()
    await browser.route(login, async route => {
      await pending
      await route.continue()
    })
    try {
      await submit.tap()
      await expect(screen.getByRole('button', 'Saving…')).toBeDisabled()
    } finally {
      release()
    }
    await expect(browser).toHaveURL('/inbox')
    await expect(screen.getByRole('navigation', 'Inbox views')).toBeVisible()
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

  test('Settings opens as a desktop drawer or mobile sheet and reloads as a page', {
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
      await expect(drawer).toHaveCount(0)
    }
    await checkDrawer(1280, 'right')
    await checkDrawer(390, 'down')
  })

  test('signing out from Settings drawer clears URL even if reopened while pending, and signing out on /settings shows not found', async ({
    app,
    browser,
    screen,
  }) => {
    await signIn({ app, browser, screen })
    await app.open('/?type=image')
    await waitForHydration(browser, 'header a[href="/settings"]')
    const settings = screen.getByRole('link', 'Settings')
    const drawer = screen.getByRole('dialog', 'Settings')
    const signOut = drawer.getByRole('button', 'Sign out')
    await settings.tap()
    await expect(drawer.getByRole('region', 'Account')).toContainText(
      credentials.user('owner').username,
    )

    const { pending, release } = holdResponse()
    await browser.route(
      { method: 'POST', url: '**/api/auth/sign-out' },
      async route => {
        await pending
        await route.continue()
      },
    )
    try {
      await signOut.tap()
      await expect(signOut).toBeDisabled()
      await drawer.getByRole('button', 'Close').tap()
      await settings.tap()
      await expect(signOut).toBeDisabled()
    } finally {
      release()
      await browser.unroute({ method: 'POST', url: '**/api/auth/sign-out' })
    }
    await expect(screen.getByRole('button', 'Sign in')).toBeEnabled()
    await expect(browser).toHaveURL('/?type=image')
    await expect(drawer).toHaveCount(0)

    await signIn({ app, browser, screen })
    await app.open('/settings')
    await waitForHydration(
      browser,
      '[aria-labelledby="settings-account"] button',
    )
    await screen
      .getByRole('region', 'Account')
      .getByRole('button', 'Sign out')
      .tap()
    await expect(browser).toHaveURL('/settings')
    await expect(screen.getByRole('heading', 'Page not found')).toBeVisible()
  })

  ownedTest(
    'a 401 from an owner mutation or query ends the session cleanly',
    { session: 'owner' },
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, screen }
      const label = `Expired session ${randomUUID()}`
      const path = await publishNote(ui, label)
      ownedPaths.push(path)
      const cookies = await browser.cookies()

      await app.open(path)
      await waitForItemSettled(ui)
      await browser.clearCookies()
      const [mutationRes] = await Promise.all([
        browser.waitForResponse('**/_serverFn/**'),
        screen.getByRole('button', 'Move to inbox').tap(),
      ])
      expect(mutationRes.status).toBe(401)
      await expect(screen.getByRole('button', 'Sign in')).toBeVisible()
      await expect(screen.getByRole('region', 'Manage item')).toBeHidden()
      await expect(screen.getByRole('article')).toContainText(label)
      await expect(screen.getByText('Something went wrong!')).toBeHidden()

      await browser.setCookies(cookies)
      await app.open(path)
      await waitForItemSettled(ui)
      await browser.clearCookies()
      const [queryRes] = await Promise.all([
        browser.waitForResponse('**/_serverFn/**'),
        screen.getByRole('banner').getByRole('link', INBOX_LINK).tap(),
      ])
      expect(queryRes.status).toBe(401)
      await expect(browser).toHaveURL('/inbox')
      await expect(screen.getByRole('button', 'Sign in')).toBeVisible()
      await expect(screen.getByRole('heading', 'Page not found')).toBeVisible()
      await expect(screen.getByText('Something went wrong!')).toBeHidden()
    },
  )

  agentTest(
    'MCP access enforces OAuth scopes, refreshes tokens, and tracks Pending -> Connected -> Disconnected independently',
    { session: 'owner' },
    async ({ firstAgent, app, browser, otherAgent, screen }) => {
      expect((await listTools(app)).status).toBe(401)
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

      await app.open('/settings')
      await expect(
        agentRow(screen, firstAgent).getByText('Pending'),
      ).toBeVisible()

      const readTools = await toolNames(app, read.accessToken)
      expect(readTools).toContain('search_items')
      expect(readTools).not.toContain('save_item')
      expect(await toolNames(app, write.accessToken)).toContain('save_item')

      await browser.reload()
      const row = agentRow(screen, firstAgent)
      await expect(row.getByText('Connected')).toBeVisible()
      await expect(row).toContainText('Last used')

      expect(read.refreshToken).toBeTruthy()
      expect(read.expiresAt).toBeGreaterThan(Date.now())
      const refresh = await refreshTokens(
        app,
        firstAgent,
        read.refreshToken ?? '',
      )
      expect(refresh.status).toBe(200)
      const refreshed = expect(await refresh.json()).toMatchSchema(
        refreshedTokenSchema,
      )
      expect(refreshed.access_token).not.toBe(read.accessToken)
      expect(await toolNames(app, refreshed.access_token)).toContain(
        'search_items',
      )

      await disconnect({ app, browser, screen }, firstAgent)
      await expectRevoked(app, firstAgent, {
        accessToken: refreshed.access_token,
        refreshToken: refreshed.refresh_token,
      })
      expect(await toolNames(app, write.accessToken)).toContain('search_items')
      await expect(
        agentRow(screen, otherAgent).getByText('Connected'),
      ).toBeVisible()

      const reconnected = await connectMcpClient(
        { app, browser, screen },
        READ,
        firstAgent,
      )
      await app.open('/settings')
      await expect(
        agentRow(screen, firstAgent).getByText('Pending'),
      ).toBeVisible()
      expect(await toolNames(app, reconnected.accessToken)).toContain(
        'search_items',
      )
      expect((await listTools(app, read.accessToken)).status).toBe(401)
      await browser.reload()
      await expect(
        agentRow(screen, firstAgent).getByText('Connected'),
      ).toBeVisible()
    },
  )
})
