import { expect } from 'e2e'
import { z } from 'zod'
import { waitForHydration } from './support/hydration'
import {
  connectMcpClient,
  listTools,
  mcpClient,
  mcpClientTest,
} from './support/mcp'

const refreshedTokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
})

mcpClientTest(
  'OAuth consent, token refresh, Disconnect and /mcp work as before',
  { session: 'owner' },
  async ({ app, browser, screen }) => {
    const client = await mcpClient(app)
    const { refreshToken } = await connectMcpClient(
      { app, browser, screen },
      'mcp:read offline_access',
      client,
    )
    const refresh = (token: string) =>
      fetch(`${app.baseUrl}/api/auth/oauth2/token`, {
        body: new URLSearchParams({
          client_id: client.clientId,
          grant_type: 'refresh_token',
          refresh_token: token,
          resource: `${app.baseUrl}/mcp`,
        }),
        method: 'POST',
      })

    expect(Boolean(refreshToken)).toBe(true)
    const response = await refresh(refreshToken ?? '')
    expect(response.status).toBe(200)
    const tokens = expect(await response.json()).toMatchSchema(
      refreshedTokenSchema,
    )
    const tools = await listTools(app, tokens.access_token)
    expect(tools.status).toBe(200)
    expect(tools.names).toContain('list_tags')

    await app.open('/settings')
    const disconnectLabel = `Disconnect ${client.name}`
    await waitForHydration(browser, `button[aria-label="${disconnectLabel}"]`)
    await screen.getByRole('button', disconnectLabel).tap()
    const confirm = screen.getByRole('alertdialog', `${disconnectLabel}?`)
    await confirm.getByRole('button', 'Disconnect').tap()
    await expect(confirm).toHaveCount(0)
    const clientName = screen.getByText(client.name, { exact: true })
    await expect(clientName).toHaveCount(0)
    await browser.reload()
    await expect(clientName).toHaveCount(0)
    expect((await listTools(app, tokens.access_token)).status).toBe(401)
    const revokedRefresh = await refresh(tokens.refresh_token)
    expect(revokedRefresh.status).toBe(400)
    expect(await revokedRefresh.json()).toMatchSchema(
      z.object({ error: z.literal('invalid_grant') }),
    )
  },
)
