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

/** Extracts the item id from a `/items/<id>` detail path. */
export const idOf = (path: string) => path.slice('/items/'.length)

type Ui = Pick<TestFixtures & WebFixtures, 'app' | 'browser'>

/** Opens `path`, accepting the browser's prompt to leave a dirty form. */
export const openDiscardingDraft = async (
  { app, browser }: Ui,
  path: string,
) => {
  const stopAccepting = await browser.onDialog('accept')
  try {
    await app.open(path)
  } finally {
    await stopAccepting()
  }
}

/**
 * Deletes an item for good with the buttons on its page, and waits for the
 * gallery that follows.
 */
export const deleteItemFromPage = async (
  { app, browser, screen }: Ui & Pick<TestFixtures, 'screen'>,
  path: string,
) => {
  await app.open(path)
  await waitForItemInteractivity(browser)
  await screen.getByRole('button', 'Delete item').tap()
  await screen
    .getByRole('alertdialog')
    .getByRole('button', 'Delete permanently')
    .tap()
  await screen.getByRole('button', 'Add item').waitFor()
}

type InboxServer = typeof import('../../src/lib/items/inbox-server')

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

/**
 * Removes owned items and any named discard records in one server-side batch
 * through the app's own server functions (cleaning D1, tags, and R2 files
 * without opening every item page in the browser). One failed request does not
 * stop the others; the first error is thrown once all have settled.
 */
const removeOwnedItems = async (
  { app, browser }: Ui,
  items: readonly OwnedItem[],
) => {
  const ids = [...new Set(items.map(({ path }) => idOf(path)).filter(Boolean))]
  const discardedLabels = [
    ...new Set(
      items
        .map(({ discardedLabel }) => discardedLabel)
        .filter((label): label is string => Boolean(label)),
    ),
  ]
  if (ids.length === 0 && discardedLabels.length === 0) {
    return
  }
  // A failed test can leave a navigation in flight, a page that blocks scripts
  // or a dirty form, and none of them can run the cleanup.
  await openDiscardingDraft({ app, browser }, '/')
  await browser.evaluate(
    async ({ itemIds, labels }) => {
      const modulePath = '/src/lib/items/inbox-server.ts'
      const { deleteInbox, forgetDiscarded, getDiscarded }: InboxServer =
        await import(modulePath)
      const CHUNK = 50
      const failures: unknown[] = []
      const settle = async (requests: Promise<unknown>[]) => {
        for (const result of await Promise.allSettled(requests)) {
          if (result.status === 'rejected') {
            failures.push(result.reason)
          }
        }
      }
      const forgetLabels = async () => {
        const wanted = new Set(labels)
        const { entries } = await getDiscarded()
        await settle(
          entries
            .filter(
              entry =>
                (entry.title !== null && wanted.has(entry.title)) ||
                (entry.sourceHost !== null && wanted.has(entry.sourceHost)),
            )
            .map(({ id }) => forgetDiscarded({ data: { id } })),
        )
      }
      for (let i = 0; i < itemIds.length; i += CHUNK) {
        // biome-ignore lint/performance/noAwaitInLoops: bounded chunked cleanup
        await settle([
          deleteInbox({ data: { ids: itemIds.slice(i, i + CHUNK) } }),
        ])
      }
      if (labels.length > 0) {
        await settle([forgetLabels()])
      }
      if (failures.length > 0) {
        throw failures[0]
      }
      return null
    },
    { itemIds: ids, labels: discardedLabels },
  )
}

/**
 * Runs `body`, then removes the items `owned` returns, pass or fail. Restores
 * the cookies first, for tests that end the session.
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
    const items = owned()
    if (items.length > 0) {
      await ui.browser.setCookies(cookies)
      await removeOwnedItems(ui, items)
    }
  }
}

const withOwnedItems = (base: typeof test) =>
  base.extend<{ ownedItems: OwnedItem[]; ownedPaths: string[] }>({
    ownedItems: async ({ app, browser }, use) => {
      const items: OwnedItem[] = []
      await removingOwned(
        { app, browser },
        () => items,
        () => use(items),
      )
    },
    ownedPaths: async ({ app, browser }, use) => {
      const paths: string[] = []
      await removingOwned(
        { app, browser },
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
