import { randomUUID } from 'node:crypto'
import type { WebFixtures } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { expect } from 'e2e'
import { waitForEditForm, waitForHydration } from './support/hydration'
import {
  deleteItemFromPage,
  ownedInboxWriterTest,
  ownedTest,
  waitForItemInteractivity,
} from './support/owned'
import { publishNote } from './support/publish-note'

type Ui = Pick<TestFixtures & WebFixtures, 'app' | 'browser' | 'screen'>

async function edit(ui: Ui) {
  await waitForItemInteractivity(ui.browser)
  await ui.screen.getByRole('button', 'Edit item').tap()
}

async function saveTitle({ screen }: Ui, value: string) {
  await screen.getByRole('textbox', 'Title').fill(value)
  await screen.getByRole('button', 'Save changes').tap()
}

async function expectSaved({ screen }: Ui, title: string) {
  await expect(
    screen.getByRole('heading', title, { exact: true }),
  ).toBeVisible()
  await expect(screen.getByRole('button', 'Edit item')).toBeVisible()
  await expect(screen.getByRole('textbox', 'Title')).toHaveCount(0)
}

describe('Items and editing', { session: 'owner' }, () => {
  ownedTest(
    'saves blocked or unreachable links cleanly without metadata',
    async ({ app, browser, ownedPaths, screen }) => {
      const host = `social-${randomUUID()}.invalid`
      const source = `https://${host}/post`
      await app.open('/?add=true')
      const dialog = screen.getByRole('dialog', 'Add item')
      await dialog.getByRole('textbox', 'URL').fill(source)
      await dialog.getByRole('button', 'Publish item').tap()
      await dialog.waitFor({ state: 'hidden' })
      const path = await screen.getByRole('link', host).getAttribute('href')
      if (!path) {
        throw new Error('The saved link has no item path.')
      }
      ownedPaths.push(path)
      await app.open(path)

      await expect(screen.getByRole('link', 'Open link')).toHaveAttribute(
        'href',
        source,
      )
      await expect
        .poll(() =>
          browser.evaluate(() => {
            const editor = document.querySelector('article #edit')
            return {
              images: document.querySelectorAll('article img').length,
              text: [...(editor?.parentElement?.children ?? [])]
                .filter(element => element !== editor)
                .slice(0, 2)
                .map(element => element.textContent),
            }
          }),
        )
        .toEqual({
          images: 0,
          text: ['Open link', `Source${host}`],
        })
    },
  )

  ownedInboxWriterTest(
    'leaving the item page asks before discarding edits, and saving closes the form and persists across item page, gallery drawer, inbox drawer, and inbox Edit link',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, screen }
      const label = `Edit flow ${randomUUID().slice(0, 8)}`
      const path = await publishNote(ui, label)
      ownedPaths.push(path)

      // Leaving a dirty item page asks first: keep the draft, then discard it.
      await app.open(path)
      await edit(ui)
      const title = screen.getByRole('textbox', 'Title')
      const home = screen.getByRole('link', 'Taste', { exact: true })
      const discard = screen.getByRole('alertdialog', 'Discard changes?')
      await title.fill(`${label} draft`)
      await home.tap()
      await expect(discard).toBeVisible()
      await discard.getByRole('button', 'Keep editing').tap()
      await expect(discard).toBeHidden()
      await expect(browser).toHaveURL(path)
      await expect(title).toHaveValue(`${label} draft`)
      await home.tap()
      await discard.getByRole('button', 'Discard', { exact: true }).tap()
      await expect(browser).toHaveURL('/')
      await expect(
        screen.getByRole('link', label, { exact: true }),
      ).toBeVisible()

      await app.open(path)
      await edit(ui)
      const pageTitle = `${label} on item page`
      await saveTitle(ui, pageTitle)
      await expectSaved(ui, pageTitle)

      await app.open('/')
      await waitForHydration(browser, `a[href="${path}"]`)
      await screen.getByRole('link', pageTitle, { exact: true }).tap()
      await expect(screen.getByRole('dialog', pageTitle)).toBeVisible()
      await edit(ui)
      const galleryTitle = `${label} in gallery drawer`
      await saveTitle(ui, galleryTitle)
      await expectSaved(ui, galleryTitle)
      await expect(screen.getByRole('dialog', galleryTitle)).toBeVisible()

      await app.open(path)
      await expectSaved(ui, galleryTitle)
      await waitForItemInteractivity(browser)
      await screen.getByRole('button', 'Move to inbox').tap()
      await screen.getByText('Inbox · only you can see this').waitFor()
      await app.open('/inbox')
      await waitForHydration(browser, `a[href="${path}"]`)
      await screen.getByRole('link', galleryTitle, { exact: true }).tap()
      await expect(screen.getByRole('dialog', galleryTitle)).toBeVisible()
      await edit(ui)
      const inboxTitle = `${label} in inbox drawer`
      await saveTitle(ui, inboxTitle)
      await expectSaved(ui, inboxTitle)
      await expect(screen.getByRole('dialog', inboxTitle)).toBeVisible()

      await app.open('/inbox')
      await waitForHydration(browser, `a[href="${path}"]`)
      const row = screen.getByRole('listitem').filter({
        has: screen.getByRole('link', inboxTitle, { exact: true }),
      })
      await row.getByRole('link', 'Edit', { exact: true }).tap()
      await expect(browser).toHaveURL(`${path}?edit=true#edit`)
      await waitForEditForm(screen)
      const inboxEditTitle = `${label} via Edit link`
      await saveTitle(ui, inboxEditTitle)
      await expectSaved(ui, inboxEditTitle)
      await expect(browser).toHaveURL(path)
      await browser.reload()
      await expectSaved(ui, inboxEditTitle)
    },
  )

  ownedTest(
    'an edit from another tab updates untouched fields while preserving local unsaved edits',
    async ({ app, browser, ownedPaths, screen }) => {
      const ui = { app, browser, screen }
      const label = `Multi-tab ${randomUUID().slice(0, 8)}`
      const path = await publishNote(ui, label)
      ownedPaths.push(path)
      await app.open(path)
      await edit(ui)
      const title = screen.getByRole('textbox', 'Title')
      const note = screen.getByRole('textbox', 'Note')
      const description = screen.getByRole('textbox', 'Description')
      const credit = screen.getByRole('textbox', 'Credit author')
      const localTitle = `${label} from first tab`
      await title.fill(localTitle)
      await note.fill('An edit to undo after refresh')
      await credit.fill('An edit to undo before refresh')
      await credit.fill('')

      const [original] = browser.tabs()
      if (!original) {
        throw new Error('The draft tab is missing')
      }
      const other = await browser.newTab()
      try {
        await app.open(path)
        await edit(ui)
        await note.fill('Note saved from second tab')
        await description.fill('Description saved from second tab')
        await credit.fill('Author saved from second tab')
        await screen.getByRole('button', 'Save changes').tap()
        await expect(screen.getByRole('button', 'Edit item')).toBeVisible()
      } finally {
        await other.close()
        await original.activate()
      }

      const nextTime = await browser.evaluate(() => Date.now() + 60_000)
      await browser.clock.setFixedTime(nextTime)
      await browser.evaluate(() =>
        window.dispatchEvent(new Event('visibilitychange')),
      )
      await expect(description).toHaveValue('Description saved from second tab')
      await expect(title).toHaveValue(localTitle)
      await expect(note).toHaveValue('An edit to undo after refresh')
      await expect(credit).toHaveValue('Author saved from second tab')
      await note.fill(label)
      await screen.getByRole('button', 'Save changes').tap()
      await expectSaved(ui, localTitle)
      await app.open(path)
      await edit(ui)
      await expect(title).toHaveValue(localTitle)
      await expect(description).toHaveValue('Description saved from second tab')
      await expect(note).toHaveValue('Note saved from second tab')
      await expect(credit).toHaveValue('Author saved from second tab')
    },
  )

  ownedTest(
    'deleting an item from its page removes it from the gallery and its URL',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Delete flow ${randomUUID().slice(0, 8)}`
      const path = await publishNote({ app, screen }, label)
      ownedPaths.push(path)

      await deleteItemFromPage({ app, browser, screen }, path)
      await expect(browser).toHaveURL('/')
      await expect(screen.getByRole('link', label)).toHaveCount(0)

      await app.open(path)
      await expect(screen.getByRole('heading', 'Item not found')).toBeVisible()
      ownedPaths.pop()
    },
  )
})
