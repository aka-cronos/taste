import { test } from '@e2e-dev/web'
import { credentials, expect } from 'e2e'
import { prepareMcpClients } from './support/mcp'

const MCP_ROLES = ['shared', 'read-only', 'auth-a', 'auth-b'] as const

// Resets stale local OAuth clients and rate-limit counters from earlier runs,
// pre-registers the shared OAuth clients so parallel workers never hit the
// registration rate limit (#163), signs in once through the test login, and
// saves the `owner` session for every test with `{ session: 'owner' }`.
test.setup(
  'sign in as the owner through the test login',
  { sessions: ['owner'] },
  async ({ app, browser, screen, session }) => {
    await prepareMcpClients(app, MCP_ROLES)

    const owner = credentials.user('owner')
    await app.open('/test-login')
    await screen.getByLabel('Test login password').fill(owner.password)
    await screen.getByRole('button', 'Sign in as test owner').tap()

    await expect(browser).toHaveURL('/inbox')
    await expect(screen.getByRole('navigation', 'Inbox views')).toBeVisible()

    await session.save('owner')
  },
)
