import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import { test } from './support/inbox'
import { executeLocalSql } from './support/local-sql'
import { ownedTest } from './support/owned'
import { seedItems } from './support/seed-items'

const drawerModule = /\/src\/components\/gallery\/item-drawer\.tsx(?:\?|$)/u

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
