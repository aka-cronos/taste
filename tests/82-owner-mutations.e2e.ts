import { randomUUID } from 'node:crypto'
import type { WebFixtures } from '@e2e-dev/web'
import { describe, test } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { credentials, expect } from 'e2e'

type Ui = Pick<TestFixtures & WebFixtures, 'app' | 'browser' | 'screen'>
type Screen = Ui['screen']
interface OwnedItem {
  discardedLabel?: string
  path: string
}
type OwnedUi = Ui & { ownedItems: OwnedItem[] }

const inboxLink = /^Inbox,/u
const digits = /\d+/u

// Opens a page and waits for the network to settle before checking its controls.
async function open({ app, browser }: Ui, path: string) {
  await browser.goto(new URL(path, app.baseUrl).href, {
    waitUntil: 'networkidle',
  })
}

async function removeOwnedItem(ui: Ui, item: OwnedItem) {
  const { screen } = ui
  await open(ui, item.path)
  if (!(await screen.getByRole('heading', 'Item not found').isVisible())) {
    await screen.getByRole('button', 'Delete item').waitFor()
    await screen.getByRole('button', 'Delete item').tap()
    await screen.getByRole('button', 'Delete permanently').tap()
    await screen.getByRole('alertdialog').waitFor({ state: 'hidden' })
    await screen.getByRole('button', 'Add item').waitFor()
  }
  if (item.discardedLabel) {
    await open(ui, '/inbox/discarded')
    const forget = screen.getByRole('button', `Forget ${item.discardedLabel}`)
    if (await forget.isVisible()) {
      await forget.tap()
      await forget.waitFor({ state: 'hidden' })
    }
  }
}

const ownedTest = test.extend<{ ownedItems: OwnedItem[] }>({
  ownedItems: async ({ app, browser, screen }, use) => {
    const items: OwnedItem[] = []
    const cookies = await browser.cookies()
    try {
      await use(items)
    } finally {
      await browser.setCookies(cookies)
      const removeNext = async (index: number): Promise<void> => {
        const item = items[index]
        if (!item) {
          return
        }
        try {
          await removeOwnedItem({ app, browser, screen }, item)
        } finally {
          await removeNext(index + 1)
        }
      }
      await removeNext(0)
    }
  },
})

async function publishNote(ui: OwnedUi, label: string) {
  const { screen } = ui
  await open(ui, '/?add=true')
  await screen.getByRole('dialog', 'Add item').waitFor()
  await screen.getByRole('group', 'Item type').getByRole('button', 'Note').tap()
  await screen.getByRole('textbox', 'Note').fill(label)
  await screen.getByRole('textbox', 'Description').fill(label)
  await screen.getByRole('button', 'Publish item').tap()
  await screen.getByRole('dialog', 'Add item').waitFor({ state: 'hidden' })
  const path = await screen.getByRole('link', label).getAttribute('href')
  if (!path) {
    throw new Error(`Published note ${label} has no detail link`)
  }
  ui.ownedItems.push({ path })
  return path
}

// A link with a source URL, retitled so its Discarded entry has a unique label.
// Notes without a source leave no Discarded entry.
async function publishLink(ui: OwnedUi, label: string) {
  const { screen } = ui
  const source = `https://example.com/?verification82=${randomUUID()}`
  await open(ui, '/?add=true')
  await screen.getByRole('dialog', 'Add item').waitFor()
  await screen.getByRole('textbox', 'URL').fill(source)
  await screen.getByRole('textbox', 'Description').fill(label)
  await screen.getByRole('button', 'Publish item').tap()
  await screen.getByRole('dialog', 'Add item').waitFor({ state: 'hidden' })
  const path = await screen
    .getByRole('article')
    .filter({ has: screen.getByText(label) })
    .getByRole('link')
    .getAttribute('href')
  if (!path) {
    throw new Error(`Published link ${label} has no detail link`)
  }
  ui.ownedItems.push({ path, discardedLabel: label })
  await open(ui, `${path}?edit=true`)
  await screen.getByRole('textbox', 'Title').fill(label)
  await screen.getByRole('button', 'Save changes').tap()
  await screen.getByRole('heading', label).waitFor()
  return path
}

async function moveToInbox(ui: Ui, path: string) {
  const { screen } = ui
  await open(ui, path)
  await screen.getByRole('button', 'Move to inbox').tap()
  await screen.getByText('Inbox · only you can see this').waitFor()
}

function inboxRow(screen: Screen, label: string) {
  return screen
    .getByRole('list', 'Inbox items')
    .getByRole('listitem')
    .filter({ has: screen.getByRole('link', label) })
}

function itemsLabel(count: number) {
  return `Inbox, ${count} ${count === 1 ? 'item' : 'items'}`
}

describe('owner actions', { session: 'owner' }, () => {
  ownedTest(
    'moving an item to the inbox refreshes the item and the header count',
    async ({ app, browser, ownedItems, screen }) => {
      const ui = { app, browser, ownedItems, screen }
      const path = await publishNote(ui, `Visibility 82 ${randomUUID()}`)
      await open(ui, path)
      const before = await screen
        .getByRole('banner')
        .getByRole('link', inboxLink)
        .getAttribute('aria-label')
      const count = Number(before?.match(digits)?.[0] ?? 0)

      await screen.getByRole('button', 'Move to inbox').tap()

      await expect(screen.getByText('Moved to inbox.')).toBeVisible()
      await expect(
        screen.getByText('Inbox · only you can see this'),
      ).toBeVisible()
      await expect(
        screen.getByRole('banner').getByRole('link', itemsLabel(count + 1)),
      ).toBeVisible()
      await app.screenshot('1-visibility-refresh')
    },
  )

  ownedTest(
    'inbox toasts show the count the server returned: publish',
    async ({ app, browser, ownedItems, screen }) => {
      const ui = { app, browser, ownedItems, screen }
      const labels = [
        `Publish 82 A ${randomUUID()}`,
        `Publish 82 B ${randomUUID()}`,
      ] as const
      await moveToInbox(ui, await publishNote(ui, labels[0]))
      await moveToInbox(ui, await publishNote(ui, labels[1]))
      await open(ui, '/inbox')
      await inboxRow(screen, labels[1]).waitFor()

      await screen.getByRole('checkbox', `Select ${labels[0]}`).check()
      await screen.getByRole('checkbox', `Select ${labels[1]}`).check()
      await screen.getByRole('button', 'Publish selected').tap()

      await expect(
        screen.getByText('Published 2 items to your gallery.'),
      ).toBeVisible()
      await expect(inboxRow(screen, labels[0])).toBeHidden()
      await expect(inboxRow(screen, labels[1])).toBeHidden()
      await app.screenshot('3a-publish-count')
    },
  )

  ownedTest(
    'inbox toasts show the count the server returned: discard',
    async ({ app, browser, ownedItems, screen }) => {
      const ui = { app, browser, ownedItems, screen }
      const keep = `Discard 82 keep ${randomUUID()}`
      const label = `Discard 82 ${randomUUID()}`
      await moveToInbox(ui, await publishNote(ui, keep))
      await moveToInbox(ui, await publishLink(ui, label))
      await open(ui, '/inbox')
      await inboxRow(screen, label).waitFor()

      await inboxRow(screen, label).getByRole('button', 'Discard').tap()
      await screen
        .getByRole('alertdialog', 'Discard 1 item?')
        .getByRole('button', 'Discard')
        .tap()

      await expect(screen.getByText('Discarded 1 item.')).toBeVisible()
      await expect(inboxRow(screen, label)).toBeHidden()
      await expect(inboxRow(screen, keep)).toBeVisible()
      await app.screenshot('3b-discard-count')
      await screen
        .getByRole('navigation', 'Inbox views')
        .getByRole('link', 'Discarded')
        .tap()
      await expect(screen.getByRole('button', `Forget ${label}`)).toBeVisible()
    },
  )

  ownedTest(
    'inbox toasts show the count the server returned: delete',
    async ({ app, browser, ownedItems, screen }) => {
      const ui = { app, browser, ownedItems, screen }
      const keep = `Delete 82 keep ${randomUUID()}`
      const label = `Delete 82 ${randomUUID()}`
      await moveToInbox(ui, await publishNote(ui, keep))
      await moveToInbox(ui, await publishNote(ui, label))
      await open(ui, '/inbox')
      await inboxRow(screen, label).waitFor()

      await inboxRow(screen, label).getByRole('button', 'Delete').tap()
      await screen
        .getByRole('alertdialog', 'Delete 1 item?')
        .getByRole('button', 'Delete permanently')
        .tap()

      await expect(screen.getByText('Deleted 1 item.')).toBeVisible()
      await expect(inboxRow(screen, label)).toBeHidden()
      await expect(inboxRow(screen, keep)).toBeVisible()
      await app.screenshot('3c-delete-count')
    },
  )

  ownedTest(
    'discarded toasts show the count the server returned: forget',
    async ({ app, browser, ownedItems, screen }) => {
      const ui = { app, browser, ownedItems, screen }
      const label = `Forget 82 ${randomUUID()}`
      await moveToInbox(ui, await publishLink(ui, label))
      await open(ui, '/inbox')
      await inboxRow(screen, label).getByRole('button', 'Discard').tap()
      await screen
        .getByRole('alertdialog', 'Discard 1 item?')
        .getByRole('button', 'Discard')
        .tap()
      await screen.getByText('Discarded 1 item.').waitFor()
      await open(ui, '/inbox/discarded')

      await screen.getByRole('button', `Forget ${label}`).tap()

      await expect(
        screen.getByText('Forgot 1 item. Agents can save it again.'),
      ).toBeVisible()
      await expect(screen.getByRole('button', `Forget ${label}`)).toBeHidden()
      await app.screenshot('3d-forget-count')
    },
  )

  test('the add form shows a validation error under its field', async ({
    app,
    browser,
    screen,
  }) => {
    await open({ app, browser, screen }, '/?add=true')
    await screen.getByRole('dialog', 'Add item').waitFor()

    await screen.getByRole('textbox', 'URL').fill('not a url')
    await screen.getByRole('button', 'Publish item').tap()

    await expect(
      screen.getByRole('dialog', 'Add item').getByRole('alert'),
    ).toHaveText('Invalid URL.')
    await expect(screen.getByRole('dialog', 'Add item')).toBeVisible()
    await app.screenshot('4a-add-field-error')
  })

  ownedTest(
    'the edit form saves a new title that persists after reload',
    async ({ app, browser, ownedItems, screen }) => {
      const ui = { app, browser, ownedItems, screen }
      const before = `Edit 82 before ${randomUUID()}`
      const after = `Edit 82 after ${randomUUID()}`
      const path = await publishNote(ui, before)
      await open(ui, `${path}?edit=true`)

      await screen.getByRole('textbox', 'Title').fill(after)
      await screen.getByRole('button', 'Save changes').tap()
      await screen.getByRole('heading', after).waitFor()
      await browser.reload()

      await expect(screen.getByRole('heading', after)).toBeVisible()
      await app.screenshot('4b-edit-persisted')
    },
  )

  ownedTest(
    'a 401 from an owner mutation ends the session',
    async ({ app, browser, ownedItems, screen }) => {
      const ui = { app, browser, ownedItems, screen }
      const label = `Expired mutation 82 ${randomUUID()}`
      await open(ui, await publishNote(ui, label))
      await screen.getByRole('button', 'Move to inbox').waitFor()
      await browser.clearCookies()

      const [response] = await Promise.all([
        browser.waitForResponse('**/_serverFn/**'),
        screen.getByRole('button', 'Move to inbox').tap(),
      ])

      expect(response.status).toBe(401)
      await expect(screen.getByRole('button', 'Sign in')).toBeVisible()
      await expect(screen.getByRole('region', 'Manage item')).toBeHidden()
      await expect(screen.getByRole('article')).toContainText(label)
      await expect(screen.getByText('Something went wrong!')).toBeHidden()
      await app.screenshot('2a-mutation-401-ends-session')
    },
  )

  ownedTest(
    'a 401 from an owner query ends the session',
    async ({ app, browser, ownedItems, screen }) => {
      const ui = { app, browser, ownedItems, screen }
      await open(ui, await publishNote(ui, `Expired query 82 ${randomUUID()}`))
      await screen.getByRole('button', 'Move to inbox').waitFor()
      await browser.clearCookies()

      const [response] = await Promise.all([
        browser.waitForResponse('**/_serverFn/**'),
        screen.getByRole('banner').getByRole('link', inboxLink).tap(),
      ])

      expect(response.status).toBe(401)
      await expect(browser).toHaveURL('/inbox')
      await expect(screen.getByRole('button', 'Sign in')).toBeVisible()
      await expect(screen.getByRole('heading', 'Page not found')).toBeVisible()
      await expect(screen.getByText('Something went wrong!')).toBeHidden()
      await app.screenshot('2b-query-401-ends-session')
    },
  )
})

// Signs in on its own: signing out revokes the session, so it never uses the shared one.
test('signing out removes owner controls and guards the inbox', async ({
  app,
  browser,
  screen,
}) => {
  await open({ app, browser, screen }, '/test-login')
  await screen
    .getByLabel('Test login password')
    .fill(credentials.user('owner').password)
  await screen.getByRole('button', 'Sign in as test owner').tap()
  await screen.getByRole('heading', 'Inbox').waitFor()

  await screen.getByRole('button', 'Sign out').tap()

  await expect(screen.getByRole('button', 'Sign in')).toBeVisible()
  await expect(
    screen.getByRole('banner').getByRole('link', inboxLink),
  ).toBeHidden()
  await expect(screen.getByRole('heading', 'Page not found')).toBeVisible()
  await app.screenshot('2c-sign-out')
})
