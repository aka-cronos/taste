import { test } from '@e2e-dev/web'
import { expect } from 'e2e'

export const ownedTest = test.extend<{ ownedPaths: string[] }>({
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
        const deleteButton = screen.getByRole('button', 'Delete item')
        await deleteButton.waitFor()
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
