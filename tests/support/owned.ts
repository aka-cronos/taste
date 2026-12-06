import { test } from '@e2e-dev/web'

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
        await screen.getByRole('button', 'Delete item').tap()
        await screen.getByRole('button', 'Delete permanently').tap()
        await screen.getByRole('button', 'Add item').waitFor()
        await removeNext(index + 1)
      }
      await removeNext(0)
    }
  },
})
