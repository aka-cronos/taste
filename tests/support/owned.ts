import type { Browser } from '@e2e-dev/web'
import { expect } from 'e2e'
import { waitForHydration } from './hydration'
import { inboxCountTest, inboxWriterTest, test } from './inbox'

/**
 * Waits until the item page's edit controls answer taps, such as
 * `Move to inbox` and `Delete item`.
 */
export const waitForItemInteractivity = (browser: Browser) =>
  waitForHydration(browser, '#edit button')

const withOwnedPaths = (base: typeof test) =>
  base.extend<{ ownedPaths: string[] }>({
    ownedPaths: async ({ app, browser, screen }, use) => {
      const paths: string[] = []
      try {
        await use(paths)
      } finally {
        const removeNext = async (index: number): Promise<void> => {
          const path = paths[index]
          if (!path) {
            return
          }
          await browser.goto(new URL(path, app.baseUrl).href, {
            waitUntil: 'networkidle',
          })
          await waitForItemInteractivity(browser)
          const deleteButton = screen.getByRole('button', 'Delete item')
          const confirmButton = screen.getByRole('button', 'Delete permanently')
          await expect(async () => {
            if (!(await confirmButton.isVisible())) {
              await deleteButton.tap()
            }
            await expect(confirmButton).toBeVisible({ timeout: 1000 })
          }).toPass()
          await confirmButton.tap()
          await screen.getByRole('button', 'Add item').waitFor()
          await removeNext(index + 1)
        }
        await removeNext(0)
      }
    },
  })

/**
 * A test that owns the items it creates: push each item's path to
 * `ownedPaths` and the fixture deletes them afterwards, pass or fail.
 */
export const ownedTest = withOwnedPaths(test)

/** An `ownedTest` that moves its items into or out of the inbox. */
export const ownedInboxWriterTest = withOwnedPaths(inboxWriterTest)

/** An `ownedTest` that asserts the inbox count. */
export const ownedInboxCountTest = withOwnedPaths(inboxCountTest)
