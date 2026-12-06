import { randomUUID } from 'node:crypto'
import type { Browser } from '@e2e-dev/web'
import { describe, test } from '@e2e-dev/web'
import { expect } from 'e2e'

const INBOX_LINK = /^Inbox/u
const INBOX_COUNT = /\d+/u

const waitForItemInteractivity = async (browser: Browser) => {
  await expect
    .poll(() =>
      browser.evaluate(() => {
        const button = document.querySelector('#edit button')
        return (
          button !== null &&
          Object.keys(button).some(key => key.startsWith('__reactProps$'))
        )
      }),
    )
    .toBe(true)
}

const ownedTest = test.extend<{ ownedPaths: string[] }>({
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
        await screen.getByRole('button', 'Delete item').tap()
        await screen.getByRole('button', 'Delete permanently').tap()
        await screen.getByRole('button', 'Add item').waitFor()
        await removeNext(index + 1)
      }
      await removeNext(0)
    }
  },
})

describe('bootstrap user paths', () => {
  test('an unset contact URL leaves the removal link hidden', async ({
    app,
    screen,
  }) => {
    await app.open('/')

    await expect(screen.getByRole('link', 'Request removal')).toBeHidden()
  })

  ownedTest(
    'the header inbox count includes an item moved to the inbox after reload',
    {
      session: 'owner',
    },
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Verification 83 ${randomUUID()}`
      await app.open('/?add=true')
      await screen.getByRole('dialog', 'Add item').waitFor()
      await screen
        .getByRole('group', 'Item type')
        .getByRole('button', 'Note')
        .tap()
      await screen
        .getByRole('textbox', 'Note')
        .fill('Synthetic verification 83 note.')
      await screen.getByRole('textbox', 'Description').fill(label)
      await screen.getByRole('button', 'Publish item').tap()
      await screen.getByRole('dialog', 'Add item').waitFor({ state: 'hidden' })
      const path = await screen.getByRole('link', label).getAttribute('href')
      if (!path) {
        throw new Error('Published note has no detail link')
      }
      ownedPaths.push(path)
      const inboxName = await screen
        .getByRole('banner')
        .getByRole('link', INBOX_LINK)
        .getAttribute('aria-label')
      const before = Number(inboxName?.match(INBOX_COUNT)?.[0] ?? 0)
      await browser.goto(new URL(path, app.baseUrl).href, {
        waitUntil: 'networkidle',
      })
      await waitForItemInteractivity(browser)

      await screen.getByRole('button', 'Move to inbox').tap()
      await screen.getByText('Inbox · only you can see this').waitFor()
      await app.open('/inbox')
      await screen.getByRole('link', label).waitFor()
      await browser.reload()
      await screen.getByRole('link', label).waitFor()
      const count = before + 1

      await expect(
        screen.getByRole(
          'link',
          `Inbox, ${count} ${count === 1 ? 'item' : 'items'}`,
        ),
      ).toBeVisible()
      await expect(screen.getByRole('link', label)).toBeVisible()
    },
  )
})
