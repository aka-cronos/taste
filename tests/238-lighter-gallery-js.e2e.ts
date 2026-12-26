import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import { test } from './support/inbox'
import { executeLocalSql } from './support/local-sql'
import { ownedTest } from './support/owned'
import { seedItems } from './support/seed-items'
import { signInAsOwner } from './support/sign-in'

const drawerModule = /\/src\/components\/gallery\/item-drawer\.tsx(?:\?|$)/u
const authClientModule = /\/src\/lib\/auth\/client\.ts(?:\?|$)/u
const settingsModule =
  /\/src\/components\/settings\/settings-drawer\.tsx(?:\?|$)/u
const toasterModule = /\/src\/components\/ui\/sonner\.tsx(?:\?|$)/u

describe('Gallery lazy panels', () => {
  test('a signed-out visitor gets a confirmation on their first share', async ({
    app,
    browser,
    screen,
  }) => {
    const id = `gallery-share-${randomUUID()}`
    const title = `Reference ${id}`
    await seedItems(app, [{ at: 1, id, note: 'Synthetic reference', title }])
    await browser.addInitScript(() => {
      Object.defineProperty(navigator.clipboard, 'writeText', {
        value: async () => undefined,
      })
    })
    try {
      await app.open(`/?q=${encodeURIComponent(title)}`)
      await waitForHydration(browser, `a[href="/items/${id}"]`)
      await screen.getByRole('link', title, { exact: true }).tap()
      const item = screen.getByRole('dialog', title)
      await item.getByRole('button', 'Copy link').tap()

      await expect(screen.getByText('Link copied.')).toBeVisible()
    } finally {
      await executeLocalSql(app, `DELETE FROM items WHERE id = '${id}';`)
    }
  })

  test('offers Reload after the item drawer module fails to load', async ({
    app,
    browser,
    screen,
  }) => {
    const id = `gallery-panel-load-${randomUUID()}`
    const title = `Reference ${id}`
    await seedItems(app, [{ at: 1, id, note: 'Synthetic reference', title }])
    try {
      await browser.route(drawerModule, route => route.abort())
      await app.open(`/?q=${encodeURIComponent(title)}`)
      await waitForHydration(browser, `a[href="/items/${id}"]`)
      await screen.getByRole('link', title, { exact: true }).tap()

      const notice = screen.getByRole('alert')
      await expect(notice).toContainText('Could not open this.')
      await expect(notice.getByRole('button', 'Reload')).toBeVisible()
    } finally {
      await browser.unroute(drawerModule)
      await executeLocalSql(app, `DELETE FROM items WHERE id = '${id}';`)
    }
  })

  test('offers Reload when the sign-in code fails to load', async ({
    app,
    browser,
    screen,
  }) => {
    await browser.route(authClientModule, route => route.abort())
    await app.open('/')
    await waitForHydration(browser, 'header button')
    await screen.getByRole('button', 'Sign in').tap()

    const notice = screen.getByRole('alert')
    await expect(notice).toContainText('Could not start the sign-in.')
    await browser.unroute(authClientModule)
    await notice.getByRole('button', 'Reload').tap()
    await expect(notice).toHaveCount(0)
    await waitForHydration(browser, 'header button')
    await expect(screen.getByRole('button', 'Sign in')).toBeVisible()
  })

  test('pressing Sign in again loads the auth client and starts Google sign-in', async ({
    app,
    browser,
    screen,
  }) => {
    const socialSignIn = '**/api/auth/sign-in/social'
    await browser.route(authClientModule, route => route.abort())
    await browser.route(socialSignIn, route =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ redirect: false }),
        status: 200,
      }),
    )
    await app.open('/')
    await waitForHydration(browser, 'header button')
    const signIn = screen.getByRole('button', 'Sign in')
    await signIn.tap()
    const notice = screen.getByRole('alert')
    await expect(notice).toContainText('Could not start the sign-in.')
    await browser.unroute(authClientModule)

    const [request] = await Promise.all([
      browser.waitForRequest(socialSignIn),
      signIn.tap(),
    ])

    expect(request.method).toBe('POST')
    expect(JSON.parse(request.postData ?? '')).toMatchObject({
      provider: 'google',
    })
    await expect(notice).toHaveCount(0)
  })

  const copyOutcomes = [
    { message: 'Link copied.', rejects: false },
    { message: 'Could not copy the link.', rejects: true },
  ]
  for (const { message, rejects } of copyOutcomes) {
    test(`shows "${message}" when the toaster fails to load`, async ({
      app,
      browser,
      screen,
    }) => {
      const id = `gallery-copy-${randomUUID()}`
      const title = `Reference ${id}`
      await seedItems(app, [{ at: 1, id, note: 'Synthetic reference', title }])
      await browser.addInitScript(denied => {
        Object.defineProperty(navigator.clipboard, 'writeText', {
          value: () =>
            denied
              ? Promise.reject(new Error('Test clipboard rejection'))
              : Promise.resolve(),
        })
      }, rejects)
      try {
        await browser.route(toasterModule, route => route.abort())
        await app.open(`/?q=${encodeURIComponent(title)}`)
        await waitForHydration(browser, `a[href="/items/${id}"]`)
        await screen.getByRole('link', title, { exact: true }).tap()
        const item = screen.getByRole('dialog', title)
        await item.getByRole('button', 'Copy link').tap()

        // Over the open drawer, and within reach.
        const notice = screen.getByRole('alert')
        await expect(notice).toContainText(
          `${message} Part of this page could not load.`,
        )
        await notice.getByRole('button', 'Reload').tap()
        await expect(notice).toHaveCount(0)
      } finally {
        await browser.unroute(toasterModule)
        await executeLocalSql(app, `DELETE FROM items WHERE id = '${id}';`)
      }
    })
  }

  test('warns the owner when the toaster fails to load', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    await browser.route(toasterModule, route => route.abort())
    await app.open('/')

    const notice = screen.getByRole('alert')
    await expect(notice).toContainText('Part of this page could not load.')
    await expect(notice.getByRole('button', 'Reload')).toBeVisible()
  })

  test('drops the owner’s message on sign-out when the toaster fails to load', async ({
    app,
    browser,
    screen,
  }) => {
    await browser.addInitScript(() => {
      Object.defineProperty(navigator.clipboard, 'writeText', {
        value: async () => undefined,
      })
    })
    await signInAsOwner({ app, browser, screen })
    await browser.route(toasterModule, route => route.abort())
    await app.open('/settings')
    await waitForHydration(
      browser,
      '[aria-labelledby="settings-account"] button',
    )
    const notice = screen.getByRole('alert')
    await expect(notice).toContainText('Part of this page could not load.')
    await screen.getByRole('button', 'Copy MCP URL').tap()
    await expect(notice).toContainText('MCP URL copied.')

    await screen
      .getByRole('region', 'Account')
      .getByRole('button', 'Sign out')
      .tap()
    await expect(screen.getByRole('button', 'Sign in')).toBeEnabled()
    await expect(notice).toHaveCount(0)
  })

  test('shows both notices when the toaster and Settings fail to load', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    await browser.setViewport({ height: 844, width: 390 })
    await browser.route(toasterModule, route => route.abort())
    await browser.route(settingsModule, route => route.abort())
    await app.open('/?settings=true')

    await expect(screen.getByRole('alert')).toHaveCount(2)
    await expect(screen.getByText('Could not open this.')).toBeVisible()
    const gap = await browser.evaluate(() => {
      const [upper, lower] = [...document.querySelectorAll('[role="alert"]')]
        .map(alert => alert.getBoundingClientRect())
        .sort((a, b) => a.top - b.top)
      return upper && lower ? lower.top - upper.bottom : -1
    })
    expect(gap).toBeGreaterThan(0)
  })

  test('keeps Reload and the add form within reach when the form opens after a notice', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    await browser.setViewport({ height: 844, width: 390 })
    await browser.route(toasterModule, route => route.abort())
    await app.open('/')
    const notice = screen.getByRole('alert')
    await expect(notice).toContainText('Part of this page could not load.')
    await waitForHydration(browser, 'main button')
    await screen.getByRole('button', 'Add item').tap()
    const form = screen.getByRole('dialog', 'Add item')
    await expect(form).toBeVisible()

    // The form's last control scrolls clear of the notice.
    await form.getByRole('button', 'Publish item').tap()
    await expect(form).toBeVisible()
    await browser.unroute(toasterModule)
    await notice.getByRole('button', 'Reload').tap()
    await expect(notice).toHaveCount(0)
  })

  test('the settings search parameter opens the owner’s Settings drawer', {
    session: 'owner',
  }, async ({ app, screen }) => {
    await app.open('/?settings=true')

    await expect(screen.getByRole('dialog', 'Settings')).toBeVisible()
  })

  ownedTest(
    'the item search parameter opens the owner’s drawer with editing available',
    { session: 'owner' },
    async ({ app, ownedPaths, screen }) => {
      const id = `gallery-deep-link-${randomUUID()}`
      const title = `Reference ${id}`
      await seedItems(app, [{ at: 1, id, note: 'Synthetic reference', title }])
      ownedPaths.push(`/items/${id}`)

      await app.open(`/?item=${id}`)

      const item = screen.getByRole('dialog', title)
      await expect(item.getByRole('button', 'Edit item')).toBeVisible()
    },
  )
})
