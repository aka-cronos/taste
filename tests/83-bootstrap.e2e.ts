import { randomUUID } from 'node:crypto'
import { describe, test } from '@e2e-dev/web'
import { expect } from 'e2e'

describe('bootstrap user paths', () => {
  test('an unset contact URL leaves the removal link hidden', async ({
    app,
    screen,
  }) => {
    await app.open('/')

    await expect(screen.getByRole('link', 'Request removal')).toBeHidden()
  })

  test('the header inbox count includes an item moved to the inbox after reload', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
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
    try {
      await browser.goto(new URL(path, app.baseUrl).href, {
        waitUntil: 'networkidle',
      })
      await screen.getByRole('button', 'Move to inbox').waitFor()

      await screen.getByRole('button', 'Move to inbox').tap()
      await screen.getByText('Inbox · only you can see this').waitFor()
      await app.open('/inbox')
      await screen.getByRole('link', label).waitFor()
      await browser.reload()
      await screen.getByRole('link', label).waitFor()
      const count = await screen
        .getByRole('list', 'Inbox items')
        .getByRole('listitem')
        .filter({ has: screen.getByRole('checkbox') })
        .count()

      await expect(
        screen.getByRole(
          'link',
          `Inbox, ${count} ${count === 1 ? 'item' : 'items'}`,
        ),
      ).toBeVisible()
      await expect(screen.getByRole('link', label)).toBeVisible()
    } finally {
      await browser.goto(new URL(path, app.baseUrl).href, {
        waitUntil: 'networkidle',
      })
      await screen.getByRole('button', 'Delete item').tap()
      await screen.getByRole('button', 'Delete permanently').tap()
      await screen.getByRole('button', 'Add item').waitFor()
    }
  })
})
