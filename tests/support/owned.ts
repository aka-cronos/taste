import type { Browser, WebFixtures } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { waitForHydration } from './hydration'
import { inboxCountTest, inboxWriterTest, test } from './inbox'

/**
 * Waits until the item page's edit controls answer taps, such as
 * `Move to inbox` and `Delete item`.
 */
export const waitForItemInteractivity = (browser: Browser) =>
  waitForHydration(browser, '#edit button')

type Ui = Pick<TestFixtures & WebFixtures, 'app' | 'browser' | 'screen'>

/** An item a test created and its fixture removes. */
export interface OwnedItem {
  /**
   * The label `/inbox/discarded` shows for the item, when the test discards
   * it and it leaves a record there. Items without a source or an image leave
   * none.
   */
  discardedLabel?: string
  path: string
}

const removeOwnedItem = async (
  { app, browser, screen }: Ui,
  { discardedLabel, path }: OwnedItem,
) => {
  await app.open(path)
  // `isVisible` answers at once, so let the page show either outcome first.
  const editor = screen.getByRole('region', 'Manage item')
  await editor.or(screen.getByRole('heading', 'Item not found')).waitFor()
  if (await editor.isVisible()) {
    await waitForItemInteractivity(browser)
    await screen.getByRole('button', 'Delete item').tap()
    await screen.getByRole('button', 'Delete permanently').tap()
    await screen.getByRole('alertdialog').waitFor({ state: 'hidden' })
    await screen.getByRole('button', 'Add item').waitFor()
  }
  if (discardedLabel) {
    await app.open('/inbox/discarded')
    await screen.getByRole('heading', 'Discarded').waitFor()
    const forget = screen.getByRole('button', `Forget ${discardedLabel}`)
    if (await forget.isVisible()) {
      await waitForHydration(browser, `[aria-label="Forget ${discardedLabel}"]`)
      await forget.tap()
      await forget.waitFor({ state: 'hidden' })
    }
  }
}

/**
 * Runs `body`, then removes the items `owned` returns, pass or fail. Restores
 * the cookies first, for tests that end the session, and goes on to the next
 * item when one fails.
 */
const removingOwned = async (
  ui: Ui,
  owned: () => readonly OwnedItem[],
  body: () => Promise<void>,
) => {
  const cookies = await ui.browser.cookies()
  try {
    await body()
  } finally {
    await ui.browser.setCookies(cookies)
    const items = owned()
    const removeNext = async (index: number): Promise<void> => {
      const item = items[index]
      if (!item) {
        return
      }
      try {
        await removeOwnedItem(ui, item)
      } finally {
        await removeNext(index + 1)
      }
    }
    await removeNext(0)
  }
}

const withOwnedItems = (base: typeof test) =>
  base.extend<{ ownedItems: OwnedItem[]; ownedPaths: string[] }>({
    ownedItems: async ({ app, browser, screen }, use) => {
      const items: OwnedItem[] = []
      await removingOwned(
        { app, browser, screen },
        () => items,
        () => use(items),
      )
    },
    ownedPaths: async ({ app, browser, screen }, use) => {
      const paths: string[] = []
      await removingOwned(
        { app, browser, screen },
        () => paths.map(path => ({ path })),
        () => use(paths),
      )
    },
  })

/**
 * A test that owns the items it creates: push each item's path to
 * `ownedPaths` as soon as it exists and the fixture deletes it afterwards,
 * pass or fail. An item the test already deleted or discarded is skipped.
 * When discarding it leaves a record in `/inbox/discarded`, push it to
 * `ownedItems` with its `discardedLabel` instead, and the fixture forgets the
 * record too.
 */
export const ownedTest = withOwnedItems(test)

/** An `ownedTest` that moves its items into or out of the inbox. */
export const ownedInboxWriterTest = withOwnedItems(inboxWriterTest)

/** An `ownedTest` that asserts the inbox count. */
export const ownedInboxCountTest = withOwnedItems(inboxCountTest)
