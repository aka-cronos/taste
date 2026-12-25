import type { WebFixtures } from '@e2e-dev/web'
import { describe, test } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { credentials, expect } from 'e2e'
import { holdResponse, waitForHydration } from './support/hydration'

const compression = /compression/iu

type SettingsUi = Pick<TestFixtures & WebFixtures, 'app' | 'browser' | 'screen'>

async function signIn({ app, browser, screen }: SettingsUi) {
  await app.open('/test-login')
  await waitForHydration(browser, 'input[type="password"]')
  await screen
    .getByLabel('Test login password')
    .fill(credentials.user('owner').password)
  await screen.getByRole('button', 'Sign in as test owner').tap()
  await screen.getByRole('heading', 'Inbox').waitFor()
}

describe('Settings account and feedback', () => {
  test("Settings has an Account section with the owner's email and a working Sign out", async ({
    app,
    browser,
    screen,
  }) => {
    await signIn({ app, browser, screen })
    await app.open('/?type=image')
    await waitForHydration(browser, 'header a[href="/settings"]')

    await screen.getByRole('link', 'Settings').tap()
    const account = screen.getByRole('region', 'Account')
    await expect(account).toContainText(credentials.user('owner').username)
    await account.getByRole('button', 'Sign out').tap()

    await expect(screen.getByRole('button', 'Sign in')).toBeEnabled()
    await expect(screen.getByRole('dialog', 'Settings')).toHaveCount(0)
    await expect(browser).toHaveURL('/?type=image')
  })

  test('The header no longer shows Sign out; it links to Settings when signed in', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    await app.open('/')
    await waitForHydration(browser, 'header a[href="/settings"]')

    const header = screen.getByRole('banner')
    const settings = header.getByRole('link', 'Settings')
    await expect(header.getByRole('button', 'Sign out')).toHaveCount(0)
    await expect(settings).toHaveAttribute('href', '/settings')
    await settings.tap()

    await expect(screen.getByRole('dialog', 'Settings')).toBeVisible()
  })

  test('Settings has a Feedback section with "Report on GitHub" and "Message on X"', {
    session: 'owner',
  }, async ({ app, screen }) => {
    await app.open('/settings')

    const feedback = screen.getByRole('region', 'Feedback')
    const github = feedback.getByRole('link', 'Report on GitHub')
    const x = feedback.getByRole('link', 'Message on X')

    await expect(github).toHaveAttribute(
      'href',
      'https://github.com/aka-cronos/taste/issues/new?template=feedback.yml',
    )
    await expect(x).toHaveAttribute('href', 'https://x.com/akacronos')
    await expect(github).toHaveAttribute('target', '_blank')
    await expect(x).toHaveAttribute('target', '_blank')
    await expect(github).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(x).toHaveAttribute('rel', 'noopener noreferrer')
  })

  test('No image compression setting is added', { session: 'owner' }, async ({
    app,
    screen,
  }) => {
    await app.open('/settings')

    await expect(screen.getByRole('region', 'Feedback')).toBeVisible()
    await expect(screen.getByRole('main').getByText(compression)).toHaveCount(0)
  })

  test('Signing out on /settings shows Page not found', async ({
    app,
    browser,
    screen,
  }) => {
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

  test('Signing out clears the URL of Settings reopened while the request is pending', async ({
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
    }

    await expect(screen.getByRole('button', 'Sign in')).toBeEnabled()
    await expect(browser).toHaveURL('/?type=image')
    await expect(drawer).toHaveCount(0)
  })
})
