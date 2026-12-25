import { expect } from 'e2e'
import { z } from 'zod'
import {
  agentRow,
  connectMcpClient,
  disconnect,
  expectRevoked,
  listTools,
  mcpClient,
  mcpClientTest,
  refreshTokens,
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

    expect(Boolean(refreshToken)).toBe(true)
    const response = await refreshTokens(app, client, refreshToken ?? '')
    expect(response.status).toBe(200)
    const tokens = expect(await response.json()).toMatchSchema(
      refreshedTokenSchema,
    )
    const tools = await listTools(app, tokens.access_token)
    expect(tools.status).toBe(200)
    expect(tools.names).toContain('list_tags')

    await disconnect({ app, browser, screen }, client)
    await browser.reload()
    await expect(agentRow(screen, client)).toHaveCount(0)
    await expectRevoked(app, client, {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
    })
  },
)
