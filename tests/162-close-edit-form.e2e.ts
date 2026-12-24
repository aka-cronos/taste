import { randomUUID } from 'node:crypto'
import type { WebFixtures } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { expect } from 'e2e'
import { holdResponse, waitForHydration } from './support/hydration'
import {
  ownedInboxWriterTest,
  ownedTest,
  waitForItemInteractivity,
} from './support/owned'
import { publishNote } from './support/publish-note'

type Ui = Pick<TestFixtures & WebFixtures, 'app' | 'browser' | 'screen'>
type OwnedUi = Ui & { ownedPaths: string[] }

async function createNote(ui: OwnedUi, note?: string) {
  const label = `Save verification ${randomUUID().slice(0, 8)}`
  const path = await publishNote(ui, label, { note })
  ui.ownedPaths.push(path)
  return { label, path }
}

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

function serverFunctionUrls({ browser }: Ui) {
  return browser.evaluate(async () => {
    const collectionsModule = '/src/lib/collections/server.ts'
    const itemsModule = '/src/lib/items/manage-server.ts'
    const { getItemCollections } = await import(collectionsModule)
    const { saveItemEdits } = await import(itemsModule)
    return { collections: getItemCollections.url, save: saveItemEdits.url }
  })
}

async function openOtherTab(browser: Ui['browser']) {
  const [original] = browser.tabs()
  if (!original) {
    throw new Error('The draft tab is missing')
  }
  const other = await browser.newTab()
  return { original, other }
}

async function refetchOnReturn(browser: Ui['browser']) {
  // Make the cached query stale so the visibility event refetches the item.
  const nextTime = await browser.evaluate(() => Date.now() + 60_000)
  await browser.clock.setFixedTime(nextTime)
  await browser.evaluate(() =>
    window.dispatchEvent(new Event('visibilitychange')),
  )
}

describe('closing the item edit form after a save', {
  session: 'owner',
}, () => {
  ownedTest(
    'closes the direct edit form when the saved item arrives before the save settles',
    async ({ app, browser, screen, ownedPaths }) => {
      const ui = { app, browser, screen, ownedPaths }
      const { label, path } = await createNote(ui)
      const directEdit = `${path}?edit=true`
      await app.open(directEdit)
      await waitForItemInteractivity(browser)
      // The first load of the collections is over, so only the refetch is held.
      await expect(screen.getByPlaceholder('Loading…')).toHaveCount(0)
      const { collections } = await serverFunctionUrls(ui)
      const collectionsRequest = new URL(collections, app.baseUrl)
      const routePattern = `**${collectionsRequest.pathname}**`
      let refetchStarted = false
      const { pending, release } = holdResponse()
      await browser.route(routePattern, async route => {
        refetchStarted = true
        await pending
        await route.continue()
      })
      try {
        const title = `${label} saved before refetch finishes`
        await saveTitle(ui, title)
        await expect.poll(() => refetchStarted).toBe(true)
        await expect(
          screen.getByRole('heading', title, { exact: true }),
        ).toBeVisible()
        await expect(browser).toHaveURL(directEdit)
        release()

        await expectSaved(ui, title)
        await expect(browser).toHaveURL(path)
        await app.screenshot('0-held-refetch')
        await app.open(path)
        await expectSaved(ui, title)
      } finally {
        release()
        await browser.unroute(routePattern)
      }
    },
  )

  ownedInboxWriterTest(
    'a successful save closes the editor and shows the saved values on both pages and in both drawers',
    async ({ app, browser, screen, ownedPaths }) => {
      const ui = { app, browser, screen, ownedPaths }
      const { label, path } = await createNote(ui)
      await app.open(path)
      await edit(ui)
      const pageTitle = `${label} on the item page`
      await saveTitle(ui, pageTitle)
      await expectSaved(ui, pageTitle)
      await app.screenshot('1a-item-page')

      await app.open('/')
      await waitForHydration(browser, `a[href="${path}"]`)
      await screen.getByRole('link', pageTitle, { exact: true }).tap()
      await expect(screen.getByRole('dialog', pageTitle)).toBeVisible()
      await edit(ui)
      const galleryTitle = `${label} in the gallery drawer`
      await saveTitle(ui, galleryTitle)
      await expectSaved(ui, galleryTitle)
      await expect(screen.getByRole('dialog', galleryTitle)).toBeVisible()
      await app.screenshot('1b-gallery-drawer')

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
      const inboxTitle = `${label} in the inbox drawer`
      await saveTitle(ui, inboxTitle)
      await expectSaved(ui, inboxTitle)
      await expect(screen.getByRole('dialog', inboxTitle)).toBeVisible()
      await app.screenshot('1c-inbox-drawer')

      await app.open('/inbox')
      await waitForHydration(browser, `a[href="${path}"]`)
      const row = screen.getByRole('listitem').filter({
        has: screen.getByRole('link', inboxTitle, { exact: true }),
      })
      await row.getByRole('link', 'Edit', { exact: true }).tap()
      await expect(browser).toHaveURL(`${path}?edit=true#edit`)
      await waitForItemInteractivity(browser)
      const inboxEditTitle = `${label} through the inbox Edit link`
      await saveTitle(ui, inboxEditTitle)
      await expectSaved(ui, inboxEditTitle)
      await expect(browser).toHaveURL(path)
      await app.screenshot('1d-inbox-edit-link')
      await app.open(path)
      await expectSaved(ui, inboxEditTitle)
    },
  )

  ownedTest(
    'reopening shows the previous save and saving again preserves its values',
    async ({ app, browser, screen, ownedPaths }) => {
      const ui = { app, browser, screen, ownedPaths }
      const { label, path } = await createNote(ui)
      await app.open(path)
      await edit(ui)
      const firstTitle = `${label} first save`
      await saveTitle(ui, firstTitle)
      await expectSaved(ui, firstTitle)
      await edit(ui)
      const title = screen.getByRole('textbox', 'Title')
      const note = screen.getByRole('textbox', 'Note')
      await expect(title).toHaveValue(firstTitle)
      await note.fill('The second save keeps the first title')
      await screen.getByRole('button', 'Save changes').tap()
      await expectSaved(ui, firstTitle)

      await app.open(path)
      await edit(ui)
      await expect(title).toHaveValue(firstTitle)
      await expect(note).toHaveValue('The second save keeps the first title')
      await app.screenshot('2-repeated-save')
    },
  )

  ownedTest(
    'a failed save keeps the form, the edits, and the error visible',
    async ({ app, browser, screen, ownedPaths }) => {
      const ui = { app, browser, screen, ownedPaths }
      const { label, path } = await createNote(ui)
      await app.open(`${path}?edit=true`)
      await waitForItemInteractivity(browser)
      const { save } = await serverFunctionUrls(ui)
      const request = new URL(save, app.baseUrl)
      const routePattern = `**${request.pathname}`
      await browser.route(routePattern, route => route.abort())
      try {
        const draft = `${label} unsaved title`
        await saveTitle(ui, draft)
        await expect(
          screen.getByRole('alert').filter({
            hasText: 'Could not update the item. Please try again.',
          }),
        ).toBeVisible()
        await expect(screen.getByRole('textbox', 'Title')).toHaveValue(draft)
        await expect(screen.getByRole('button', 'Save changes')).toBeEnabled()
        await expect(browser).toHaveURL(`${path}?edit=true`)
        await app.screenshot('3-failed-save')
      } finally {
        await browser.unroute(routePattern)
      }
      await screen.getByRole('button', 'Cancel editing').tap()
      await expect(screen.getByRole('button', 'Edit item')).toBeVisible()
      await app.open(path)
      await edit(ui)
      await expect(screen.getByRole('textbox', 'Title')).toHaveValue('')
    },
  )

  ownedTest(
    'the discard prompt and Cancel editing preserve the last saved values',
    async ({ app, browser, screen, ownedPaths }) => {
      const ui = { app, browser, screen, ownedPaths }
      const { label, path } = await createNote(ui)
      await app.open(path)
      await edit(ui)
      const saved = `${label} kept`
      await saveTitle(ui, saved)
      await expectSaved(ui, saved)
      await edit(ui)
      const title = screen.getByRole('textbox', 'Title')
      await title.fill('Discard this draft')
      const gallery = screen.getByRole('link', 'Taste', { exact: true })
      const prompt = screen.getByRole('alertdialog', 'Discard changes?')
      await gallery.tap()
      await expect(prompt).toBeVisible()
      await app.screenshot('4a-unsaved-prompt')
      await prompt.getByRole('button', 'Keep editing').tap()
      await expect(title).toHaveValue('Discard this draft')
      await screen.getByRole('button', 'Cancel editing').tap()
      await expectSaved(ui, saved)
      await edit(ui)
      await expect(title).toHaveValue(saved)
      await app.screenshot('4b-cancel-restores-save')

      await title.fill('Discard another draft')
      await gallery.tap()
      await prompt.getByRole('button', 'Discard', { exact: true }).tap()
      await expect(browser).toHaveURL('/')
      await app.open(path)
      await expectSaved(ui, saved)
    },
  )

  ownedTest(
    'an edit from another tab updates untouched fields and respects local edits and undos',
    async ({ app, browser, screen, ownedPaths }) => {
      const ui = { app, browser, screen, ownedPaths }
      const { label, path } = await createNote(ui)
      await app.open(path)
      await edit(ui)
      const title = screen.getByRole('textbox', 'Title')
      const note = screen.getByRole('textbox', 'Note')
      const description = screen.getByRole('textbox', 'Description')
      const credit = screen.getByRole('textbox', 'Credit author')
      const localTitle = `${label} from the first tab`
      await title.fill(localTitle)
      await note.fill('An edit to undo after the refresh')
      await credit.fill('An edit to undo before the refresh')
      await credit.fill('')

      const { original, other } = await openOtherTab(browser)
      try {
        await app.open(path)
        await edit(ui)
        await note.fill('Note saved from the second tab')
        await description.fill('Description saved from the second tab')
        await credit.fill('Author saved from the second tab')
        await screen.getByRole('button', 'Save changes').tap()
        await expect(screen.getByRole('button', 'Edit item')).toBeVisible()
        await expect(description).toHaveCount(0)
      } finally {
        await other.close()
        await original.activate()
      }

      await refetchOnReturn(browser)
      await expect(description).toHaveValue(
        'Description saved from the second tab',
      )
      await expect(title).toHaveValue(localTitle)
      await expect(note).toHaveValue('An edit to undo after the refresh')
      await expect(credit).toHaveValue('Author saved from the second tab')
      await note.fill(label)
      await app.screenshot('5a-draft-with-external-change')
      await screen.getByRole('button', 'Save changes').tap()
      await expectSaved(ui, localTitle)
      await app.open(path)
      await edit(ui)
      await expect(title).toHaveValue(localTitle)
      await expect(description).toHaveValue(
        'Description saved from the second tab',
      )
      await expect(note).toHaveValue('Note saved from the second tab')
      await expect(credit).toHaveValue('Author saved from the second tab')
      await app.screenshot('5b-external-change-preserved')
    },
  )

  ownedTest(
    'keeps and saves a draft when another tab matches it and then changes it',
    async ({ app, browser, screen, ownedPaths }) => {
      const ui = { app, browser, screen, ownedPaths }
      const { path } = await createNote(ui, 'A')
      await app.open(path)
      await edit(ui)
      const note = screen.getByRole('textbox', 'Note')
      const title = screen.getByRole('textbox', 'Title')
      const save = screen.getByRole('button', 'Save changes')
      await note.fill('B')

      const { original, other } = await openOtherTab(browser)
      async function saveInOtherTab(value: string) {
        await other.activate()
        await edit(ui)
        await note.fill(value)
        const marker = `Second tab saved ${value}`
        await saveTitle(ui, marker)
        await expectSaved(ui, marker)

        await original.activate()
        await refetchOnReturn(browser)
        await expect(title).toHaveValue(marker)
        await expect(note).toHaveValue('B')
      }

      try {
        await app.open(path)
        await saveInOtherTab('B')
        await saveInOtherTab('C')
      } finally {
        await other.close()
        await original.activate()
      }

      await save.tap()
      await expectSaved(ui, 'Second tab saved C')
      await app.open(path)
      await edit(ui)
      await expect(note).toHaveValue('B')
    },
  )
})
