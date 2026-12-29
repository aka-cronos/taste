import { describe, test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import { serverFunctionRoute } from './support/server-functions'
import { signInAsOwner } from './support/sign-in'

const INBOX_LINK = /^Inbox,/u

describe('Settings URL cleanup when session ends', () => {
  test('a 401 while Settings is open closes the drawer and drops the settings param while preserving host filters', async ({
    app,
    browser,
    screen,
  }) => {
    await signInAsOwner({ app, browser, screen })
    const initialOwnerQuery = browser.waitForResponse(serverFunctionRoute)
    await app.open('/?type=image')
    await waitForHydration(browser, 'header a[href="/settings"]')
    await initialOwnerQuery

    await browser.clearCookies()
    const [response] = await Promise.all([
      browser.waitForResponse(serverFunctionRoute),
      screen.getByRole('link', 'Settings').tap(),
    ])

    expect(response.status).toBe(401)
    await expect(screen.getByRole('button', 'Sign in')).toBeVisible()
    await expect(screen.getByRole('dialog', 'Settings')).toHaveCount(0)
    await expect(browser).toHaveURL('/?type=image')
  })

  test('deliberate sign-out from the Settings drawer closes it and preserves host search params', async ({
    app,
    browser,
    screen,
  }) => {
    await signInAsOwner({ app, browser, screen })
    await app.open('/?type=image')
    await waitForHydration(browser, 'header a[href="/settings"]')
    await screen.getByRole('link', 'Settings').tap()
    const drawer = screen.getByRole('dialog', 'Settings')
    await drawer.waitFor()
    await browser.waitForURL('/settings')

    await drawer.getByRole('button', 'Sign out').tap()

    await expect(screen.getByRole('button', 'Sign in')).toBeVisible()
    await expect(drawer).toHaveCount(0)
    await expect(browser).toHaveURL('/?type=image')
  })

  test('navigating back to a stale Settings history entry while signed out strips settings and preserves host params', async ({
    app,
    browser,
    screen,
  }) => {
    await signInAsOwner({ app, browser, screen })
    await app.open('/?type=image')
    await waitForHydration(browser, 'header a[href="/settings"]')
    await screen.getByRole('link', 'Settings').tap()
    const drawer = screen.getByRole('dialog', 'Settings')
    await drawer.waitFor()
    await drawer.getByRole('button', 'Close').tap()
    await drawer.waitFor({ state: 'hidden' })
    await browser.clearCookies()
    await screen.getByRole('banner').getByRole('link', INBOX_LINK).tap()
    await screen.getByRole('button', 'Sign in').waitFor()
    await browser.back()
    await browser.waitForURL('/?type=image')

    await browser.back()

    await expect(screen.getByRole('button', 'Sign in')).toBeVisible()
    await expect(drawer).toHaveCount(0)
    await expect(browser).toHaveURL('/?type=image')
  })

  test('visiting a route with ?settings=true while signed out strips settings and preserves host params', async ({
    app,
    browser,
    screen,
  }) => {
    await app.open('/?type=image&settings=true')

    await expect(screen.getByRole('button', 'Sign in')).toBeVisible()
    await expect(screen.getByRole('dialog', 'Settings')).toHaveCount(0)
    await expect(browser).toHaveURL('/?type=image')
  })

  test('visiting /settings?settings=true while signed out strips settings and renders Page not found', async ({
    app,
    browser,
    screen,
  }) => {
    await app.open('/settings?settings=true')

    await expect(screen.getByRole('heading', 'Page not found')).toBeVisible()
    await expect(screen.getByRole('dialog', 'Settings')).toHaveCount(0)
    await expect(browser).toHaveURL('/settings')
  })
})
