import { randomUUID } from 'node:crypto'
import type { WebFixtures } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import { ownedInboxWriterTest, waitForItemInteractivity } from './support/owned'
import { publishNote } from './support/publish-note'

type Ui = Pick<TestFixtures & WebFixtures, 'app' | 'browser' | 'screen'>
type OwnedUi = Ui & { ownedPaths: string[] }

async function createNote(ui: OwnedUi, inbox = true) {
  const label = `Drawer 73 ${randomUUID()}`
  const path = await publishNote(ui, label)
  ui.ownedPaths.push(path)
  if (inbox) {
    await ui.app.open(path)
    await waitForItemInteractivity(ui.browser)
    await ui.screen.getByRole('button', 'Move to inbox').tap()
    await ui.screen.getByText('Inbox · only you can see this').waitFor()
  }
  return { label, path }
}

async function openDrawer({ browser, screen }: Ui, label: string) {
  // A gallery card link carries the label; an inbox row's checkbox does.
  await waitForHydration(
    browser,
    `a[aria-label="${label}"], [aria-label="Select ${label}"]`,
  )
  await screen.getByRole('link', label).tap()
  const drawer = screen.getByRole('dialog', label)
  await drawer.waitFor()
  return drawer
}

const discardDialog = 'Discard 1 item?'

type Drawer = ReturnType<Ui['screen']['getByRole']>

/** Labels of the rendered inbox rows, top to bottom. */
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

/**
 * Runs `act` on the open drawer for `label` and checks the drawer moves to
 * the row below it, or closes when it was the last row. `/inbox` is shared
 * with items other tests and agents save, so the next row is read from the
 * rendered list instead of assumed. Returns the label it moved to.
 */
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

/**
 * Waits until no drawer is open. It hides the page behind it from role
 * locators, so a missing row proves nothing before then. Any name, because the
 * title can change while the drawer closes.
 */
async function expectNoDrawer({ screen }: Ui) {
  await expect(screen.getByRole('dialog')).toBeHidden()
}

/** Closes the drawer on `current`, when one is open. */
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

/** Shows the drawer for `label`, closing the drawer on `current` first. */
async function showDrawer(ui: Ui, label: string, current?: string) {
  if (current === label) {
    return
  }
  await closeDrawer(ui, current)
  await openDrawer(ui, label)
}

const publishItem = (drawer: Drawer) =>
  drawer.getByRole('button', 'Publish item').tap()

describe('inbox item drawer', { session: 'owner' }, () => {
  ownedInboxWriterTest(
    'gallery and inbox open the shared item panel',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const { label, path } = await createNote(ui, false)
      await ui.app.open('/')
      await openDrawer(ui, label)
      await expect(ui.browser).toHaveURL(path)
      await ui.screen.getByRole('button', 'Close', { exact: true }).tap()
      await expect(ui.browser).toHaveURL('/')

      await ui.app.open(path)
      await waitForItemInteractivity(ui.browser)
      await ui.screen.getByRole('button', 'Move to inbox').tap()
      await ui.screen.getByText('Inbox · only you can see this').waitFor()
      await ui.app.open('/inbox')
      const drawer = await openDrawer(ui, label)

      await expect(drawer.getByRole('button', 'Edit item')).toBeVisible()
      await expect(ui.browser).toHaveURL(path)
    },
  )

  ownedInboxWriterTest(
    'the full item page asks before discarding edits',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const { label, path } = await createNote(ui)
      await ui.app.open(path)
      await waitForItemInteractivity(ui.browser)
      await ui.screen.getByRole('button', 'Edit item').tap()
      await ui.screen.getByRole('textbox', 'Title').fill(`${label} edited`)
      await ui.screen.getByRole('link', 'Taste', { exact: true }).tap()

      const dialog = ui.screen.getByRole('alertdialog', 'Discard changes?')
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', 'Keep editing').tap()
      await expect(ui.screen.getByRole('textbox', 'Title')).toHaveValue(
        `${label} edited`,
      )
      await screen.getByRole('link', 'Taste', { exact: true }).tap()
      await dialog.getByRole('button', 'Discard', { exact: true }).tap()
      await expect(browser).toHaveURL('/')
    },
  )

  ownedInboxWriterTest(
    'clicking an inbox item opens the drawer',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const { label, path } = await createNote(ui)
      await ui.app.open('/inbox')

      const drawer = await openDrawer(ui, label)
      await drawer.getByRole('button', 'Close', { exact: true }).tap()

      await expect(ui.browser).toHaveURL('/inbox')
      await expect(ui.screen.getByRole('link', label)).toHaveAttribute(
        'href',
        path,
      )
      await expect(drawer).toBeHidden()
    },
  )

  ownedInboxWriterTest(
    'an inbox title click before hydration opens the drawer',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const { label, path } = await createNote(ui)
      const inbox = '/inbox'
      const drawerPath = `${inbox}?item=${path.split('/').at(-1)}`
      await browser.route(inbox, async route => {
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
        await ui.app.open(inbox)
        await expect(screen.getByRole('link', label)).toHaveAttribute(
          'href',
          drawerPath,
        )
      } finally {
        await browser.unroute(inbox)
      }

      await screen.getByRole('link', label).tap()
      const drawer = screen.getByRole('dialog', label)
      await drawer.waitFor()

      await expect(browser).toHaveURL(drawerPath)
      await expect(drawer.getByRole('button', 'Edit item')).toBeVisible()
    },
  )

  ownedInboxWriterTest(
    'inbox links mask the drawer and query links survive reload',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const { label, path } = await createNote(ui)
      const drawer = ui.screen.getByRole('dialog', label)
      async function verifyReload(width: number) {
        await ui.browser.setViewport({ height: 640, width })
        await ui.app.open('/inbox')
        await openDrawer(ui, label)
        await expect(ui.browser).toHaveURL(path)

        await ui.browser.reload()
        await expect(ui.screen.getByRole('link', 'Gallery')).toBeVisible()
        await expect(drawer).toHaveCount(0)

        await ui.app.open(`/inbox?item=${path.split('/').at(-1)}`)
        await ui.browser.reload()
        await expect(drawer).toBeVisible()
      }
      await verifyReload(1280)
      await verifyReload(390)
    },
  )

  ownedInboxWriterTest(
    'the drawer offers Publish, Discard with the inbox confirmation, and Delete',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const { label } = await createNote(ui)
      await ui.app.open('/inbox')
      const row = screen
        .getByRole('listitem')
        .filter({ has: screen.getByRole('link', label) })
      await waitForHydration(browser, `[aria-label="Select ${label}"]`)
      await row.getByRole('button', 'Discard', { exact: true }).tap()
      const dialog = screen.getByRole('alertdialog', discardDialog)
      const listCopy = await dialog.textContent()
      await dialog.getByRole('button', 'Cancel').tap()
      const drawer = await openDrawer(ui, label)
      await expect(drawer.getByRole('button', 'Publish item')).toBeVisible()
      await expect(drawer.getByRole('button', 'Delete item')).toBeVisible()

      await drawer.getByRole('button', 'Discard item').tap()

      await expect(dialog).toBeVisible()
      await expect(dialog).toHaveText(listCopy ?? '')
    },
  )

  ownedInboxWriterTest(
    'Publish and Discard advance in list order and close after the last item',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const last = await createNote(ui)
      const middle = await createNote(ui)
      const first = await createNote(ui)
      await ui.app.open('/inbox')
      await openDrawer(ui, first.label)

      const afterFirst = await actAndAdvance(ui, first.label, publishItem)
      await showDrawer(ui, middle.label, afterFirst)
      const afterMiddle = await actAndAdvance(
        ui,
        middle.label,
        async drawer => {
          await drawer.getByRole('button', 'Discard item').tap()
          const confirmation = screen.getByRole('alertdialog', discardDialog)
          await confirmation
            .getByRole('button', 'Discard', { exact: true })
            .tap()
          await screen.getByText('Discarded 1 item.', { exact: true }).waitFor()
          await confirmation.waitFor({ state: 'hidden' })
        },
      )
      await showDrawer(ui, last.label, afterMiddle)
      const afterLast = await actAndAdvance(ui, last.label, publishItem)
      await closeDrawer(ui, afterLast)

      await expect(screen.getByRole('link', last.label)).toHaveCount(0)
      await expect(screen.getByRole('link', middle.label)).toHaveCount(0)
      await expect(screen.getByRole('link', first.label)).toHaveCount(0)
    },
  )

  ownedInboxWriterTest(
    'Delete closes the drawer and removes the item from the inbox',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const { label } = await createNote(ui)
      await ui.app.open('/inbox')
      const drawer = await openDrawer(ui, label)

      await drawer.getByRole('button', 'Delete item').tap()
      const confirmation = ui.screen.getByRole('alertdialog')
      await confirmation.getByRole('button', 'Delete permanently').tap()
      await ui.screen.getByText('Deleted 1 item.', { exact: true }).waitFor()
      await confirmation.waitFor({ state: 'hidden' })

      await expect(ui.browser).toHaveURL('/inbox')
      await expectNoDrawer(ui)
      await expect(ui.screen.getByRole('link', label)).toHaveCount(0)
    },
  )

  ownedInboxWriterTest(
    'closing preserves scroll and the selection of remaining items',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const keep = await createNote(ui)
      const publish = await createNote(ui)
      await browser.setViewport({ height: 500, width: 390 })
      await ui.app.open('/inbox')
      const keepCheckbox = screen.getByRole('checkbox', `Select ${keep.label}`)
      const publishCheckbox = screen.getByRole(
        'checkbox',
        `Select ${publish.label}`,
      )
      await waitForHydration(browser, `[aria-label="Select ${publish.label}"]`)
      await publishCheckbox.check()
      await keepCheckbox.check()
      await screen.getByRole('link', keep.label).scrollIntoView()
      const originalScroll = await browser.evaluate(() => window.scrollY)
      expect(originalScroll).toBeGreaterThan(0)
      const drawer = await openDrawer(ui, keep.label)
      await drawer.getByRole('button', 'Close', { exact: true }).tap()

      await expect(keepCheckbox).toBeChecked()
      await expect(publishCheckbox).toBeChecked()
      await expect
        .poll(() => browser.evaluate(() => window.scrollY))
        .toBe(originalScroll)

      await openDrawer(ui, publish.label)
      await closeDrawer(ui, await actAndAdvance(ui, publish.label, publishItem))

      await expect(browser).toHaveURL('/inbox')
      await expect(keepCheckbox).toBeChecked()
      await expect(publishCheckbox).toHaveCount(0)
    },
  )
})
