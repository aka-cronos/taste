import type { WebFixtures } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { credentials } from 'e2e'
import { waitForHydration } from './hydration'

/**
 * Signs in as the owner with a session of its own, for tests that end it: the
 * saved `owner` session is shared by every test.
 */
export async function signInAsOwner({
  app,
  browser,
  screen,
}: Pick<TestFixtures & WebFixtures, 'app' | 'browser' | 'screen'>) {
  await app.open('/test-login')
  await waitForHydration(browser, 'input[type="password"]')
  await screen
    .getByLabel('Test login password')
    .fill(credentials.user('owner').password)
  await screen.getByRole('button', 'Sign in as test owner').tap()
  await screen.getByRole('heading', 'Inbox').waitFor()
}
