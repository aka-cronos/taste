import { randomUUID } from 'node:crypto'
import type { WebApp, WebFixtures } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { expect } from 'e2e'
import { z } from 'zod'
import { waitForHydration } from './support/hydration'
import { inboxLinkWithCount, readInboxCount } from './support/inbox'
import { executeLocalSql } from './support/local-sql'
import { callTool, mcpAccessToken, toolData } from './support/mcp'
import { file } from './support/media-file'
import {
  ownedInboxCountTest,
  ownedInboxWriterTest,
  waitForItemInteractivity,
} from './support/owned'
import { publishNote } from './support/publish-note'

type Ui = Pick<TestFixtures & WebFixtures, 'app' | 'browser' | 'screen'>
type Drawer = ReturnType<Ui['screen']['getByRole']>

const DISCARD_DIALOG = 'Discard 1 item?'
const PENDING_MEMORIES_TAB = /^Memories, \d+ waiting$/u

let seedClock = Date.now()

async function seedInboxItem(
  app: WebApp,
  ownedPaths: string[],
  label: string,
  sourceUrl?: string,
) {
  const id = `inbox-${randomUUID()}`
  seedClock += 10
  await executeLocalSql(
    app,
    sourceUrl
      ? `INSERT INTO items (id, type, title, description, source_url, origin, status, created_at, updated_at)
         VALUES ('${id}', 'link', '${label}', '${label}', '${sourceUrl}', 'agent', 'inbox', ${seedClock}, ${seedClock});`
      : `INSERT INTO items (id, type, title, note, description, origin, status, created_at, updated_at)
         VALUES ('${id}', 'note', '${label}', '${label}', '${label}', 'agent', 'inbox', ${seedClock}, ${seedClock});`,
  )
  const path = `/items/${id}`
  ownedPaths.push(path)
  return { id, label, path }
}

async function openDrawer({ browser, screen }: Ui, label: string) {
  await waitForHydration(
    browser,
    `a[aria-label="${label}"], [aria-label="Select ${label}"]`,
  )
  await screen.getByRole('link', label).tap()
  const drawer = screen.getByRole('dialog', label)
  await drawer.waitFor()
  return drawer
}

function inboxRow(screen: Ui['screen'], label: string) {
  return screen
    .getByRole('list', 'Inbox items')
    .getByRole('listitem')
    .filter({ has: screen.getByRole('link', label) })
}

function inboxOrder({ browser }: Ui) {
  return browser.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        'ul[aria-label="Inbox items"] > li > [aria-label^="Select "]',
      ),
      row => row.getAttribute('aria-label')?.slice('Select '.length) ?? '',
    ),
  )
}

async function expectNoDrawer({ screen }: Ui) {
  await expect(screen.getByRole('dialog')).toBeHidden()
}

async function actAndAdvance(
  ui: Ui,
  label: string,
  act: (drawer: Drawer) => Promise<void>,
) {
  const drawer = ui.screen.getByRole('dialog', label)
  await drawer.waitFor()
  const order = await inboxOrder(ui)
  expect(order).toContain(label)
  const next = order[order.indexOf(label) + 1]
  await act(drawer)
  if (next === undefined) {
    await expect(ui.browser).toHaveURL('/inbox')
    await expectNoDrawer(ui)
    return
  }
  await ui.screen.getByRole('dialog', next, { exact: true }).waitFor()
  return next
}

async function closeDrawer(ui: Ui, current?: string) {
  if (current === undefined) {
    return
  }
  await ui.screen
    .getByRole('dialog', current, { exact: true })
    .getByRole('button', 'Close', { exact: true })
    .tap()
  await expect(ui.browser).toHaveURL('/inbox')
  await expectNoDrawer(ui)
}

describe('Inbox triage, drawer, count, and visitor privacy', {
  session: 'owner',
}, () => {
  // The single exclusive inbox-count test in the suite: covers both items
  // moved into the inbox and pending memories in the header count.
  ownedInboxCountTest(
    'header inbox count reflects items moved to inbox and pending memories',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, screen }
      const path = await publishNote(
        ui,
        `Count item ${randomUUID().slice(0, 8)}`,
      )
      ownedPaths.push(path)
      const memId = `cntmem-${randomUUID()}`
      const memText = `Count memory ${randomUUID().slice(0, 8)}`
      try {
        await app.open(path)
        await waitForItemInteractivity(browser)
        const before = await readInboxCount(screen)

        await screen.getByRole('button', 'Move to inbox').tap()
        await expect(screen.getByText('Moved to inbox.')).toBeVisible()
        await expect(
          screen.getByText('Inbox · only you can see this'),
        ).toBeVisible()
        await expect(inboxLinkWithCount(screen, before + 1)).toBeVisible()

        await executeLocalSql(
          app,
          `INSERT INTO memories (id, text, normalized_text, origin, status, created_at, updated_at)
           VALUES ('${memId}', '${memText}', '${memText.toLowerCase()}', 'agent', 'inbox', ${Date.now()}, ${Date.now()});`,
        )
        await app.open('/inbox')
        await expect(inboxLinkWithCount(screen, before + 2)).toBeVisible()

        await waitForHydration(browser, 'nav a[href="/inbox/memories"]')
        await screen
          .getByRole('navigation', 'Inbox views')
          .getByRole('link', PENDING_MEMORIES_TAB)
          .tap()
        const row = screen
          .getByRole('listitem')
          .filter({ has: screen.getByText(memText) })
        await row.getByRole('button', 'Publish').tap()
        await expect(inboxLinkWithCount(screen, before + 1)).toBeVisible()
      } finally {
        await executeLocalSql(
          app,
          `DELETE FROM memories WHERE id = '${memId}';`,
        )
      }
    },
  )

  ownedInboxWriterTest(
    'bulk publish, discard + forget, and permanent delete show server counts and update lists',
    async ({ app, browser, ownedItems, ownedPaths, screen }) => {
      const pubA = await seedInboxItem(
        app,
        ownedPaths,
        `Pub A ${randomUUID().slice(0, 8)}`,
      )
      const pubB = await seedInboxItem(
        app,
        ownedPaths,
        `Pub B ${randomUUID().slice(0, 8)}`,
      )
      const discLabel = `Discard ${randomUUID().slice(0, 8)}`
      const disc = await seedInboxItem(
        app,
        [],
        discLabel,
        `https://example.com/?d=${randomUUID()}`,
      )
      ownedItems.push({ discardedLabel: discLabel, path: disc.path })
      const del = await seedInboxItem(
        app,
        ownedPaths,
        `Delete ${randomUUID().slice(0, 8)}`,
      )

      await app.open('/inbox')
      await waitForHydration(browser, `[aria-label="Select ${pubA.label}"]`)
      await screen.getByRole('checkbox', `Select ${pubA.label}`).check()
      await screen.getByRole('checkbox', `Select ${pubB.label}`).check()
      await screen.getByRole('button', 'Publish selected').tap()
      await expect(
        screen.getByText('Published 2 items to your gallery.'),
      ).toBeVisible()
      await expect(inboxRow(screen, pubA.label)).toBeHidden()
      await expect(inboxRow(screen, pubB.label)).toBeHidden()

      await inboxRow(screen, del.label).getByRole('button', 'Delete').tap()
      await screen
        .getByRole('alertdialog', 'Delete 1 item?')
        .getByRole('button', 'Delete permanently')
        .tap()
      await expect(screen.getByText('Deleted 1 item.')).toBeVisible()
      await expect(inboxRow(screen, del.label)).toBeHidden()

      await inboxRow(screen, discLabel).getByRole('button', 'Discard').tap()
      await screen
        .getByRole('alertdialog', DISCARD_DIALOG)
        .getByRole('button', 'Discard')
        .tap()
      await expect(screen.getByText('Discarded 1 item.')).toBeVisible()
      await expect(inboxRow(screen, discLabel)).toBeHidden()

      await screen
        .getByRole('navigation', 'Inbox views')
        .getByRole('link', 'Discarded')
        .tap()
      const forget = screen.getByRole('button', `Forget ${discLabel}`)
      await waitForHydration(browser, `[aria-label="Forget ${discLabel}"]`)
      await forget.tap()
      await expect(
        screen.getByText('Forgot 1 item. Agents can save it again.'),
      ).toBeVisible()
      await expect(forget).toBeHidden()
    },
  )

  ownedInboxWriterTest(
    'inbox drawer masks URL, survives query reload, handles pre-hydration taps, advances on Publish/Discard, and closes on Delete',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, screen }
      const last = await seedInboxItem(
        app,
        ownedPaths,
        `Advance C ${randomUUID().slice(0, 8)}`,
      )
      const middle = await seedInboxItem(
        app,
        ownedPaths,
        `Advance B ${randomUUID().slice(0, 8)}`,
      )
      const first = await seedInboxItem(
        app,
        ownedPaths,
        `Advance A ${randomUUID().slice(0, 8)}`,
      )
      const delItem = await seedInboxItem(
        app,
        ownedPaths,
        `Delete drawer ${randomUUID().slice(0, 8)}`,
      )

      // Pre-hydration link click opens the drawer directly via query param.
      const drawerPath = `/inbox?item=${first.id}`
      await browser.route('/inbox', async route => {
        const response = await route.fetch()
        await route.fulfill({
          body: await response.text(),
          headers: {
            'content-security-policy': "script-src 'none'",
            'content-type': 'text/html; charset=utf-8',
          },
          status: response.status,
        })
      })
      try {
        await app.open('/inbox')
        await expect(screen.getByRole('link', first.label)).toHaveAttribute(
          'href',
          drawerPath,
        )
      } finally {
        await browser.unroute('/inbox')
      }
      await screen.getByRole('link', first.label).tap()
      await expect(screen.getByRole('dialog', first.label)).toBeVisible()
      await browser.reload()
      await expect(screen.getByRole('dialog', first.label)).toBeVisible()

      // Normal click masks URL to /items/<id>; reload opens the full item page.
      await app.open('/inbox')
      await openDrawer(ui, first.label)
      await expect(browser).toHaveURL(first.path)
      await browser.reload()
      await expect(screen.getByRole('link', 'Gallery')).toBeVisible()
      await expect(screen.getByRole('dialog', first.label)).toHaveCount(0)

      // Advance in list order on Publish & Discard, and close on Delete.
      await app.open('/inbox')
      await openDrawer(ui, first.label)
      const afterFirst = await actAndAdvance(ui, first.label, drawer =>
        drawer.getByRole('button', 'Publish item').tap(),
      )
      if (afterFirst !== middle.label) {
        await closeDrawer(ui, afterFirst)
        await openDrawer(ui, middle.label)
      }
      const afterMiddle = await actAndAdvance(
        ui,
        middle.label,
        async drawer => {
          await drawer.getByRole('button', 'Discard item').tap()
          const confirm = screen.getByRole('alertdialog', DISCARD_DIALOG)
          await confirm.getByRole('button', 'Discard', { exact: true }).tap()
          await screen.getByText('Discarded 1 item.', { exact: true }).waitFor()
          await confirm.waitFor({ state: 'hidden' })
        },
      )
      await closeDrawer(ui, afterMiddle)

      const delDrawer = await openDrawer(ui, delItem.label)
      await delDrawer.getByRole('button', 'Delete item').tap()
      const confirmDel = screen.getByRole('alertdialog')
      await confirmDel.getByRole('button', 'Delete permanently').tap()
      await screen.getByText('Deleted 1 item.', { exact: true }).waitFor()
      await confirmDel.waitFor({ state: 'hidden' })
      await expect(browser).toHaveURL('/inbox')
      await expectNoDrawer(ui)
      await expect(screen.getByRole('link', delItem.label)).toHaveCount(0)
      await expect(screen.getByRole('link', last.label)).toBeVisible()
    },
  )

  ownedInboxWriterTest(
    'closing the inbox drawer preserves scroll position and remaining checkbox selection',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, screen }
      const keep = await seedInboxItem(
        app,
        ownedPaths,
        `Scroll keep ${randomUUID().slice(0, 8)}`,
      )
      const publish = await seedInboxItem(
        app,
        ownedPaths,
        `Scroll pub ${randomUUID().slice(0, 8)}`,
      )
      await browser.setViewport({ height: 500, width: 390 })
      await app.open('/inbox')
      const keepBox = screen.getByRole('checkbox', `Select ${keep.label}`)
      const pubBox = screen.getByRole('checkbox', `Select ${publish.label}`)
      await waitForHydration(browser, `[aria-label="Select ${publish.label}"]`)
      await pubBox.check()
      await keepBox.check()
      await screen.getByRole('link', keep.label).scrollIntoView()
      const originalScroll = await browser.evaluate(() => window.scrollY)
      expect(originalScroll).toBeGreaterThan(0)

      const drawer = await openDrawer(ui, keep.label)
      await drawer.getByRole('button', 'Close', { exact: true }).tap()
      await expect(keepBox).toBeChecked()
      await expect(pubBox).toBeChecked()
      await expect
        .poll(() => browser.evaluate(() => window.scrollY))
        .toBe(originalScroll)

      await openDrawer(ui, publish.label)
      await closeDrawer(
        ui,
        await actAndAdvance(ui, publish.label, d =>
          d.getByRole('button', 'Publish item').tap(),
        ),
      )
      await expect(browser).toHaveURL('/inbox')
      await expect(keepBox).toBeChecked()
      await expect(pubBox).toHaveCount(0)
    },
  )

  ownedInboxWriterTest(
    'public gallery, detail, tags, inbox, discarded, and media never expose an inbox item to visitors',
    async ({ app, browser, ownedPaths, screen }) => {
      const publicTag = `pub-${randomUUID().slice(0, 8)}`
      ownedPaths.push(
        await publishNote({ app, screen }, publicTag, { tags: [publicTag] }),
      )
      const token = await mcpAccessToken({ app, browser, screen })
      const title = `Private ${randomUUID().slice(0, 8)}`
      const tag = `priv-${randomUUID().slice(0, 8)}`
      const { item } = expect(
        toolData(
          await callTool(app, token, 'save_item', {
            description: title,
            media: [file('image/png')],
            tags: [tag],
            title,
            type: 'image',
          }),
        ),
      ).toMatchSchema(
        z.object({
          item: z.object({
            id: z.string(),
            image: z.object({ url: z.string() }),
          }),
        }),
      )
      ownedPaths.push(`/items/${item.id}`)

      const [media, detail, inbox, discarded, filtered] = await Promise.all([
        fetch(item.image.url),
        fetch(`${app.baseUrl}/items/${item.id}`),
        fetch(`${app.baseUrl}/inbox`),
        fetch(`${app.baseUrl}/inbox/discarded`),
        fetch(
          `${app.baseUrl}/?q=${encodeURIComponent(title)}&tags=${encodeURIComponent(JSON.stringify([tag]))}`,
        ),
      ])
      expect(media.status).toBe(404)
      expect(detail.status).toBe(404)
      expect(inbox.status).toBe(404)
      expect(discarded.status).toBe(404)
      expect(await filtered.text()).not.toContain(`/items/${item.id}`)

      await browser.clearCookies()
      await app.open('/')
      await expect(screen.getByRole('link', title)).toHaveCount(0)
      const tags = screen.getByRole('combobox', 'Tags (match all selected)')
      await waitForHydration(browser, '#gallery-tags')
      await tags.tap()
      await expect(screen.getByRole('option', publicTag)).toBeVisible()
      await expect(screen.getByRole('option', tag)).toHaveCount(0)
      await app.open(`/items/${item.id}`)
      await expect(screen.getByText('Item not found')).toBeVisible()
    },
  )
})
