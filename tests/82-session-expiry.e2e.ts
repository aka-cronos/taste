import { randomUUID } from 'node:crypto'
import { describe, test } from '@e2e-dev/web'
import { expect } from 'e2e'

const inboxLink = /^Inbox,/u

const itemTest = test.extend<{ item: { path: string; title: string } }>({
  item: async ({ app, browser, screen }, use) => {
    const cookies = await browser.cookies()
    const title = `Session expiry 82 ${randomUUID()}`
    await app.open('/?add=true')
    await screen.getByRole('dialog', 'Add item').waitFor()
    await screen
      .getByRole('group', 'Item type')
      .getByRole('button', 'Note')
      .tap()
    await screen.getByRole('textbox', 'Note').fill(title)
    await screen.getByRole('textbox', 'Description').fill(title)
    await screen.getByRole('button', 'Publish item').tap()
    await screen.getByRole('dialog', 'Add item').waitFor({ state: 'hidden' })
    const path = await screen.getByRole('link', title).getAttribute('href')
    if (!path) {
      throw new Error('Published note has no detail link')
    }
    try {
      await browser.goto(new URL(path, app.baseUrl).href, {
        waitUntil: 'networkidle',
      })
      await screen.getByRole('button', 'Move to inbox').waitFor()
      await use({ path, title })
    } finally {
      await browser.setCookies(cookies)
      await browser.goto(new URL(path, app.baseUrl).href, {
        waitUntil: 'networkidle',
      })
      await screen.getByRole('button', 'Delete item').tap()
      await screen.getByRole('button', 'Delete permanently').tap()
      await screen.getByRole('button', 'Add item').waitFor()
    }
  },
})

describe('owner session expiry', { session: 'owner' }, () => {
  itemTest(
    'an unauthorized mutation removes owner controls',
    async ({ browser, item, screen }) => {
      await browser.clearCookies()
      const response = browser.waitForResponse('**/_serverFn/**')

      await screen.getByRole('button', 'Move to inbox').tap()
      const unauthorized = await response

      expect(unauthorized.status).toBe(401)
      await expect(screen.getByRole('button', 'Sign in')).toBeVisible()
      await expect(screen.getByRole('region', 'Manage item')).toBeHidden()
      await expect(screen.getByRole('article')).toContainText(item.title)
    },
  )

  itemTest(
    'an unauthorized query guards the inbox without a router error',
    async ({ browser, item, screen }) => {
      await browser.waitForURL(item.path)
      await browser.clearCookies()
      const response = browser.waitForResponse('**/_serverFn/**')

      await screen.getByRole('link', inboxLink).tap()
      const unauthorized = await response

      expect(unauthorized.status).toBe(401)
      await expect(screen.getByRole('button', 'Sign in')).toBeVisible()
      await expect(screen.getByRole('heading', 'Page not found')).toBeVisible()
      await expect(screen.getByText('Something went wrong!')).toBeHidden()
    },
  )
})
