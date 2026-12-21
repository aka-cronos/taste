import { randomUUID } from 'node:crypto'
import type { WebFixtures } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { expect } from 'e2e'
import { ownedTest, waitForItemInteractivity } from './support/owned'
import { publishNote } from './support/publish-note'

type Ui = Pick<TestFixtures & WebFixtures, 'app' | 'browser' | 'screen'>
type OwnedUi = Ui & { ownedPaths: string[] }

async function open({ app, browser }: Ui, path: string) {
  await browser.goto(new URL(path, app.baseUrl).href, {
    waitUntil: 'networkidle',
  })
}

async function createNote(ui: OwnedUi, inbox = true) {
  const label = `Drawer 73 ${randomUUID()}`
  const path = await publishNote(ui, label, {
    open: target => open(ui, target),
  })
  ui.ownedPaths.push(path)
  if (inbox) {
    await open(ui, path)
    await waitForItemInteractivity(ui.browser)
    await ui.screen.getByRole('button', 'Move to inbox').tap()
    await ui.screen.getByText('Inbox · only you can see this').waitFor()
  }
  return { label, path }
}

async function openDrawer({ screen }: Ui, label: string) {
  await screen.getByRole('link', label).tap()
  const drawer = screen.getByRole('dialog', label)
  await drawer.waitFor()
  return drawer
}

const discardDialog = 'Discard 1 item?'

describe('inbox item drawer', { session: 'owner' }, () => {
  ownedTest(
    'gallery and inbox open the shared item panel',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const { label, path } = await createNote(ui, false)
      await open(ui, '/')
      await openDrawer(ui, label)
      await expect(ui.browser).toHaveURL(path)
      await ui.screen.getByRole('button', 'Close', { exact: true }).tap()
      await expect(ui.browser).toHaveURL('/')

      await open(ui, path)
      await waitForItemInteractivity(ui.browser)
      await ui.screen.getByRole('button', 'Move to inbox').tap()
      await ui.screen.getByText('Inbox · only you can see this').waitFor()
      await open(ui, '/inbox')
      const drawer = await openDrawer(ui, label)

      await expect(drawer.getByRole('button', 'Edit item')).toBeVisible()
      await expect(ui.browser).toHaveURL(path)
    },
  )

  ownedTest(
    'the full item page asks before discarding edits',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const { label, path } = await createNote(ui)
      await open(ui, path)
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

  ownedTest(
    'clicking an inbox item opens the drawer',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const { label, path } = await createNote(ui)
      await open(ui, '/inbox')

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

  ownedTest(
    'inbox links mask the drawer and query links survive reload',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const { label, path } = await createNote(ui)
      const drawer = ui.screen.getByRole('dialog', label)
      async function verifyReload(width: number) {
        await ui.browser.setViewport({ height: 640, width })
        await open(ui, '/inbox')
        await openDrawer(ui, label)
        await expect(ui.browser).toHaveURL(path)

        await ui.browser.reload()
        await expect(ui.screen.getByRole('link', 'Gallery')).toBeVisible()
        await expect(drawer).toHaveCount(0)

        await open(ui, `/inbox?item=${path.split('/').at(-1)}`)
        await ui.browser.reload()
        await expect(drawer).toBeVisible()
      }
      await verifyReload(1280)
      await verifyReload(390)
    },
  )

  ownedTest(
    'the drawer offers Publish, Discard with the inbox confirmation, and Delete',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const { label } = await createNote(ui)
      await open(ui, '/inbox')
      const row = screen
        .getByRole('listitem')
        .filter({ has: screen.getByRole('link', label) })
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

  ownedTest(
    'Publish and Discard advance in list order and close after the last item',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const last = await createNote(ui)
      const middle = await createNote(ui)
      const first = await createNote(ui)
      await open(ui, '/inbox')
      const firstDrawer = await openDrawer(ui, first.label)

      await firstDrawer.getByRole('button', 'Publish item').tap()
      const middleDrawer = screen.getByRole('dialog', middle.label)
      await middleDrawer.getByRole('button', 'Discard item').tap()
      await screen
        .getByRole('alertdialog', discardDialog)
        .getByRole('button', 'Discard', { exact: true })
        .tap()
      await screen.getByText('Discarded 1 item.', { exact: true }).waitFor()
      ui.ownedPaths.splice(ui.ownedPaths.indexOf(middle.path), 1)
      const lastDrawer = screen.getByRole('dialog', last.label)
      await lastDrawer.getByRole('button', 'Publish item').tap()

      await expect(ui.browser).toHaveURL('/inbox')
      await expect(lastDrawer).toBeHidden()
      await expect(screen.getByRole('link', last.label)).toHaveCount(0)
    },
  )

  ownedTest(
    'Delete closes the drawer and removes the item from the inbox',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const { label, path } = await createNote(ui)
      await open(ui, '/inbox')
      const drawer = await openDrawer(ui, label)

      await drawer.getByRole('button', 'Delete item').tap()
      await ui.screen.getByRole('button', 'Delete permanently').tap()
      await ui.screen
        .getByText('Item permanently deleted.', { exact: true })
        .waitFor()
      ui.ownedPaths.splice(ui.ownedPaths.indexOf(path), 1)

      await expect(ui.browser).toHaveURL('/inbox')
      await expect(drawer).toBeHidden()
      await expect(ui.screen.getByRole('link', label)).toHaveCount(0)
    },
  )

  ownedTest(
    'closing preserves scroll and the selection of remaining items',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, ownedPaths, screen }
      const keep = await createNote(ui)
      const publish = await createNote(ui)
      await browser.setViewport({ height: 500, width: 390 })
      await open(ui, '/inbox')
      const keepCheckbox = screen.getByRole('checkbox', `Select ${keep.label}`)
      const publishCheckbox = screen.getByRole(
        'checkbox',
        `Select ${publish.label}`,
      )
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

      const publishDrawer = await openDrawer(ui, publish.label)
      await publishDrawer.getByRole('button', 'Publish item').tap()
      const next = screen.getByRole('dialog', keep.label)
      await next.getByRole('button', 'Close', { exact: true }).tap()

      await expect(browser).toHaveURL('/inbox')
      await expect(keepCheckbox).toBeChecked()
      await expect(publishCheckbox).toHaveCount(0)
    },
  )
})
