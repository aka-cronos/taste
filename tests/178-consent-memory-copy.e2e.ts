import { describe, test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import { mcpClient, startAuthorization } from './support/mcp'

const AUTHORIZE_URL = /\/mcp\/authorize\?/u

const READ_SUMMARY =
  'Allow your MCP client to search and read your references, including your private inbox, and your taste profile (published and recently discarded memories). It cannot edit, publish or delete anything.'

const WRITE_SUMMARY =
  'Allow your MCP client to search and read your references, including your private inbox, and your taste profile (published and recently discarded memories). It can also save references and propose memories to your inbox, and edit metadata. It cannot publish or delete anything.'

describe('MCP consent memory copy', { session: 'owner' }, () => {
  test('read-only consent names references, private inbox, and taste profile memories', async ({
    app,
    browser,
    screen,
  }) => {
    const client = await mcpClient(app, 'read-only')
    const { authorizeUrl } = await startAuthorization(
      { app, browser },
      'mcp:read',
      client,
    )

    await app.open(authorizeUrl)

    await expect(browser).toHaveURL(AUTHORIZE_URL)
    await expect(screen.getByRole('heading', 'Connect to Taste')).toBeVisible()
    await expect(screen.getByText(READ_SUMMARY)).toBeVisible()
    await expect(
      screen.getByText('Requested permissions: mcp:read'),
    ).toBeVisible()
    await waitForHydration(browser, 'main form button')
    await expect(screen.getByRole('button', 'Allow read access')).toBeEnabled()
  })

  test('read and write consent also names saving references, proposing memories, and editing metadata', async ({
    app,
    browser,
    screen,
  }) => {
    const client = await mcpClient(app, 'shared')
    const { authorizeUrl } = await startAuthorization(
      { app, browser },
      'mcp:read mcp:write',
      client,
    )

    await app.open(authorizeUrl)

    await expect(browser).toHaveURL(AUTHORIZE_URL)
    await expect(screen.getByRole('heading', 'Connect to Taste')).toBeVisible()
    await expect(screen.getByText(WRITE_SUMMARY)).toBeVisible()
    await expect(
      screen.getByText('Requested permissions: mcp:read mcp:write'),
    ).toBeVisible()
    await waitForHydration(browser, 'main form button')
    await expect(
      screen.getByRole('button', 'Allow read and write access'),
    ).toBeEnabled()
  })
})
