import { randomUUID } from 'node:crypto'
import { describe, test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { inboxLinkWithCount, readInboxCount } from './support/inbox'
import { ownedInboxCountTest, waitForItemInteractivity } from './support/owned'
import { publishNote } from './support/publish-note'

describe('bootstrap user paths', () => {
  test('an unset contact URL leaves the removal link hidden', async ({
    app,
    screen,
  }) => {
    await app.open('/')

    await expect(screen.getByRole('link', 'Request removal')).toBeHidden()
  })

  ownedInboxCountTest(
    'the header inbox count includes an item moved to the inbox after reload',
    {
      session: 'owner',
    },
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Verification 83 ${randomUUID()}`
      const path = await publishNote({ app, screen }, label, {
        note: 'Synthetic verification 83 note.',
      })
      ownedPaths.push(path)
      const before = await readInboxCount(screen)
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

      await expect(inboxLinkWithCount(screen, before + 1)).toBeVisible()
      await expect(screen.getByRole('link', label)).toBeVisible()
    },
  )
})
