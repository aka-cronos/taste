import { randomUUID } from 'node:crypto'
import type { Browser, WebApp, WebFixtures } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import { executeLocalSql } from './support/local-sql'
import { ownedInboxWriterTest } from './support/owned'
import { seedInboxItem } from './support/seed-items'
import {
  holdServerFunction,
  serverFunction,
  serverFunctionRoute,
} from './support/server-functions'

const INBOX_LINK = /^Inbox/u

async function openInbox(app: WebApp, browser: Browser, label: string) {
  await app.open('/inbox')
  await waitForHydration(browser, `[aria-label="Select ${label}"]`)
}

/**
 * Waits until the drawer has left an item that is out of the inbox, and closes
 * it if it went on to the next row.
 */
async function returnToInbox(
  { browser, screen }: Pick<TestFixtures & WebFixtures, 'browser' | 'screen'>,
  { label, path }: { label: string; path: string },
) {
  const drawer = screen.getByRole('dialog')
  await expect(browser.locator(`a[href="${path}"]`)).toHaveCount(0)
  await expect(drawer.getByRole('heading', label, { exact: true })).toHaveCount(
    0,
  )
  if (new URL(await browser.url()).pathname !== '/inbox') {
    await drawer.getByRole('button', 'Close', { exact: true }).tap()
  }
  await expect(browser).toHaveURL('/inbox')
  await expect(drawer).toBeHidden()
}

describe('Instant inbox item open', { session: 'owner' }, () => {
  ownedInboxWriterTest(
    'Clicking an item in /inbox opens ItemDrawer immediately with the item data already present in the active inboxQuery cache, while the full ItemView fills in when the background request completes.',
    async ({ app, browser, ownedPaths, screen }) => {
      const title = `Instant inbox ${randomUUID().slice(0, 8)}`
      const note = 'Synthetic inbox note shown immediately from its row.'
      await seedInboxItem(app, ownedPaths, title, { note })
      await openInbox(app, browser, title)

      const held = await holdServerFunction(browser, 'getOwnerItem')
      const drawer = screen.getByRole('dialog', title)
      try {
        await screen.getByRole('link', title).tap()
        await expect(drawer.getByText(note)).toBeVisible()
        await held.requested
        await expect(drawer.getByText('Loading…')).toHaveCount(0)
        await expect(drawer.getByRole('button', 'Edit item')).toHaveCount(0)
        await expect(drawer.getByRole('button', 'Publish item')).toHaveCount(0)
        await expect(drawer.getByRole('button', 'Discard item')).toHaveCount(0)
        await expect(drawer.getByRole('button', 'Delete item')).toHaveCount(0)
        await app.screenshot('254-1-held')
      } finally {
        held.release()
        await browser.unroute(serverFunctionRoute)
      }

      await expect(drawer.getByRole('button', 'Edit item')).toBeVisible()
      await expect(drawer.getByRole('button', 'Publish item')).toBeVisible()
      await expect(drawer.getByRole('button', 'Discard item')).toBeVisible()
      await expect(drawer.getByRole('button', 'Delete item')).toBeVisible()
      await app.screenshot('254-1-loaded')
    },
  )

  ownedInboxWriterTest(
    'Opening or closing the item drawer over /inbox does not re-fetch the inbox list when the inbox query is already active on screen.',
    async ({ app, browser, ownedPaths, screen }) => {
      const title = `No refetch ${randomUUID().slice(0, 8)}`
      const note = 'Synthetic inbox item for stale open and close.'
      await seedInboxItem(app, ownedPaths, title, { note })
      await openInbox(app, browser, title)

      const inboxRequests: string[] = []
      await browser.route(serverFunctionRoute, async route => {
        const name = serverFunction(route.request.url)
        if (name === 'getInbox') {
          inboxRequests.push(name)
        }
        await route.continue()
      })
      try {
        await browser.clock.setFixedTime(
          await browser.evaluate(() => Date.now() + 31_000),
        )
        await screen.getByRole('link', title).tap()
        const drawer = screen.getByRole('dialog', title)
        await expect(drawer.getByRole('button', 'Edit item')).toBeVisible()
        await drawer.getByRole('button', 'Close', { exact: true }).tap()
        await expect(drawer).toBeHidden()
        expect(inboxRequests).toEqual([])
        await app.screenshot('254-2-stale-open-close')
      } finally {
        await browser.unroute(serverFunctionRoute)
      }
    },
  )

  ownedInboxWriterTest(
    'Inbox actions (publish, discard, delete) and returning to the tab still refresh inbox data normally.',
    async ({ app, browser, ownedItems, ownedPaths, screen }) => {
      const pub = await seedInboxItem(
        app,
        ownedPaths,
        `Publish refresh ${randomUUID().slice(0, 8)}`,
      )
      const discTitle = `Discard refresh ${randomUUID().slice(0, 8)}`
      const disc = await seedInboxItem(app, [], discTitle, {
        sourceUrl: `https://example.com/?inbox254=${randomUUID()}`,
      })
      ownedItems.push({ discardedLabel: discTitle, path: disc.path })
      const del = await seedInboxItem(
        app,
        ownedPaths,
        `Delete refresh ${randomUUID().slice(0, 8)}`,
      )

      await openInbox(app, browser, pub.label)

      const late = await seedInboxItem(
        app,
        ownedPaths,
        `Late arrival ${randomUUID().slice(0, 8)}`,
      )

      const inboxRequests: string[] = []
      await browser.route(serverFunctionRoute, async route => {
        const name = serverFunction(route.request.url)
        if (name === 'getInbox') {
          inboxRequests.push(name)
        }
        await route.continue()
      })
      try {
        await browser.clock.setFixedTime(
          await browser.evaluate(() => Date.now() + 31_000),
        )
        await browser.evaluate(() => {
          Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            value: 'hidden',
          })
          window.dispatchEvent(new Event('visibilitychange'))
          Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            value: 'visible',
          })
          window.dispatchEvent(new Event('visibilitychange'))
          return null
        })
        await expect.poll(() => inboxRequests.length).toBeGreaterThanOrEqual(1)
        // The clock may only move on once the new list is in: a response that
        // lands after the move counts as fresh, and coming back asks for nothing.
        await expect(screen.getByRole('link', late.label)).toBeVisible()

        const beforePageReturn = inboxRequests.length
        await browser.clock.setFixedTime(
          await browser.evaluate(() => Date.now() + 31_000),
        )
        await screen.getByRole('link', 'Taste').tap()
        await expect(screen.getByRole('button', 'Add item')).toBeVisible()
        await screen.getByRole('link', INBOX_LINK).tap()
        await expect(screen.getByRole('list', 'Inbox items')).toBeVisible()
        await expect
          .poll(() => inboxRequests.length)
          .toBeGreaterThan(beforePageReturn)
      } finally {
        await browser.unroute(serverFunctionRoute)
      }

      // Publish from the drawer updates the inbox list and D1.
      await screen.getByRole('link', pub.label).tap()
      const pubDrawer = screen.getByRole('dialog', pub.label)
      await pubDrawer.getByRole('button', 'Publish item').tap()
      await returnToInbox({ browser, screen }, pub)
      expect(
        await executeLocalSql(
          app,
          `SELECT status FROM items WHERE id='${pub.id}';`,
        ),
      ).toEqual([{ status: 'published' }])

      // Discard from the drawer updates the inbox list and D1.
      await screen.getByRole('link', disc.label).tap()
      const discDrawer = screen.getByRole('dialog', disc.label)
      await discDrawer.getByRole('button', 'Discard item').tap()
      const confirmDiscard = screen.getByRole('alertdialog', 'Discard 1 item?')
      await confirmDiscard.getByRole('button', 'Discard', { exact: true }).tap()
      await confirmDiscard.waitFor({ state: 'hidden' })
      await returnToInbox({ browser, screen }, disc)
      expect(
        await executeLocalSql(
          app,
          `SELECT id FROM items WHERE id='${disc.id}';`,
        ),
      ).toEqual([])

      // Delete from the drawer updates the inbox list and D1.
      await screen.getByRole('link', del.label).tap()
      const delDrawer = screen.getByRole('dialog', del.label)
      await delDrawer.getByRole('button', 'Delete item').tap()
      const confirmDelete = screen.getByRole('alertdialog')
      await confirmDelete
        .getByRole('button', 'Delete permanently', { exact: true })
        .tap()
      await confirmDelete.waitFor({ state: 'hidden' })
      await expect(screen.getByRole('dialog')).toBeHidden()
      await expect(browser).toHaveURL('/inbox')
      await expect(screen.getByRole('link', del.label)).toHaveCount(0)
      expect(
        await executeLocalSql(
          app,
          `SELECT id FROM items WHERE id='${del.id}';`,
        ),
      ).toEqual([])
      await app.screenshot('254-3-actions-and-return')
    },
  )
})
