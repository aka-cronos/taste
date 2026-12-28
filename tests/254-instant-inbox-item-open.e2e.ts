import { randomUUID } from 'node:crypto'
import type { Browser, WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'
import { holdResponse, waitForHydration } from './support/hydration'
import { executeLocalSql } from './support/local-sql'
import { ownedInboxWriterTest } from './support/owned'
import { seedItems } from './support/seed-items'

const rpc = '**/_serverFn/**'
const INBOX_LINK = /^Inbox/u
const serverFunctionSchema = z.object({ export: z.string() })

function serverFunction(url: string) {
  const id = new URL(url).pathname.split('/').at(-1) ?? ''
  const { export: name } = serverFunctionSchema.parse(
    JSON.parse(Buffer.from(id, 'base64url').toString()),
  )
  return name.split('_createServerFn_')[0]
}

async function holdServerFunction(browser: Browser, name: string) {
  const requested = holdResponse()
  const response = holdResponse()
  await browser.route(rpc, async route => {
    if (serverFunction(route.request.url) === name) {
      requested.release()
      await response.pending
    }
    await route.continue()
  })
  return {
    release: response.release,
    requested: requested.pending,
  }
}

let seedClock = Date.now()

async function seedInboxItem(
  app: WebApp,
  ownedPaths: string[],
  title: string,
  note: string,
  sourceUrl?: string,
) {
  const id = `inbox-254-${randomUUID()}`
  seedClock += 10
  await seedItems(app, [
    {
      at: seedClock,
      description: sourceUrl ? note : '',
      id,
      status: 'inbox',
      title,
      ...(sourceUrl ? { sourceUrl, type: 'link' } : { note }),
    },
  ])
  const path = `/items/${id}`
  ownedPaths.push(path)
  return { id, note, path, title }
}

async function openInbox(app: WebApp, browser: Browser, label: string) {
  await app.open('/inbox')
  await waitForHydration(browser, `[aria-label="Select ${label}"]`)
}

describe('Instant inbox item open', { session: 'owner' }, () => {
  ownedInboxWriterTest(
    'Clicking an item in /inbox opens ItemDrawer immediately with the item data already present in the active inboxQuery cache, while the full ItemView fills in when the background request completes.',
    async ({ app, browser, ownedPaths, screen }) => {
      const title = `Instant inbox ${randomUUID().slice(0, 8)}`
      const note = 'Synthetic inbox note shown immediately from its row.'
      await seedInboxItem(app, ownedPaths, title, note)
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
        await browser.unroute(rpc)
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
      await seedInboxItem(app, ownedPaths, title, note)
      await openInbox(app, browser, title)

      const inboxRequests: string[] = []
      await browser.route(rpc, async route => {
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
        await browser.unroute(rpc)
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
        'Synthetic publish item.',
      )
      const discTitle = `Discard refresh ${randomUUID().slice(0, 8)}`
      const disc = await seedInboxItem(
        app,
        [],
        discTitle,
        'Synthetic discard item.',
        `https://example.com/?inbox254=${randomUUID()}`,
      )
      ownedItems.push({ discardedLabel: discTitle, path: disc.path })
      const del = await seedInboxItem(
        app,
        ownedPaths,
        `Delete refresh ${randomUUID().slice(0, 8)}`,
        'Synthetic delete item.',
      )

      await openInbox(app, browser, pub.title)

      const inboxRequests: string[] = []
      await browser.route(rpc, async route => {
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
        await browser.unroute(rpc)
      }

      // Publish from the drawer updates the inbox list and D1.
      await screen.getByRole('link', pub.title).tap()
      const pubDrawer = screen.getByRole('dialog', pub.title)
      await pubDrawer.getByRole('button', 'Publish item').tap()
      await expect(browser.locator(`a[href="${pub.path}"]`)).toHaveCount(0)
      await expect(
        screen.getByRole('dialog').getByRole('heading', pub.title, {
          exact: true,
        }),
      ).toHaveCount(0)
      if (new URL(await browser.url()).pathname !== '/inbox') {
        await screen
          .getByRole('dialog')
          .getByRole('button', 'Close', { exact: true })
          .tap()
      }
      await expect(browser).toHaveURL('/inbox')
      await expect(screen.getByRole('dialog')).toBeHidden()
      expect(
        await executeLocalSql(
          app,
          `SELECT status FROM items WHERE id='${pub.id}';`,
        ),
      ).toEqual([{ status: 'published' }])

      // Discard from the drawer updates the inbox list and D1.
      await screen.getByRole('link', disc.title).tap()
      const discDrawer = screen.getByRole('dialog', disc.title)
      await discDrawer.getByRole('button', 'Discard item').tap()
      const confirmDiscard = screen.getByRole('alertdialog', 'Discard 1 item?')
      await confirmDiscard.getByRole('button', 'Discard', { exact: true }).tap()
      await confirmDiscard.waitFor({ state: 'hidden' })
      await expect(browser.locator(`a[href="${disc.path}"]`)).toHaveCount(0)
      await expect(
        screen.getByRole('dialog').getByRole('heading', disc.title, {
          exact: true,
        }),
      ).toHaveCount(0)
      if (new URL(await browser.url()).pathname !== '/inbox') {
        await screen
          .getByRole('dialog')
          .getByRole('button', 'Close', { exact: true })
          .tap()
      }
      await expect(browser).toHaveURL('/inbox')
      await expect(screen.getByRole('dialog')).toBeHidden()
      expect(
        await executeLocalSql(
          app,
          `SELECT id FROM items WHERE id='${disc.id}';`,
        ),
      ).toEqual([])

      // Delete from the drawer updates the inbox list and D1.
      await screen.getByRole('link', del.title).tap()
      const delDrawer = screen.getByRole('dialog', del.title)
      await delDrawer.getByRole('button', 'Delete item').tap()
      const confirmDelete = screen.getByRole('alertdialog')
      await confirmDelete
        .getByRole('button', 'Delete permanently', { exact: true })
        .tap()
      await confirmDelete.waitFor({ state: 'hidden' })
      await expect(screen.getByRole('dialog')).toBeHidden()
      await expect(browser).toHaveURL('/inbox')
      await expect(screen.getByRole('link', del.title)).toHaveCount(0)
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
