import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
  clientEntry,
  holdResponse,
  waitForHydration,
} from './support/hydration'
import { ownedInboxWriterTest, waitForItemInteractivity } from './support/owned'
import { publishNote } from './support/publish-note'

describe('controls before hydration', { session: 'owner' }, () => {
  ownedInboxWriterTest(
    'an inbox row action takes effect when the page hydrates late',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Late hydration 144 ${randomUUID()}`
      const path = await publishNote({ app, screen }, label)
      ownedPaths.push(path)
      await app.open(path)
      await waitForItemInteractivity(browser)
      await screen.getByRole('button', 'Move to inbox').tap()
      await screen.getByText('Inbox · only you can see this').waitFor()
      const discard = screen
        .getByRole('listitem')
        .filter({ has: screen.getByRole('link', label) })
        .getByRole('button', 'Discard')
      const { pending, release } = holdResponse()
      await browser.route(clientEntry, async route => {
        await pending
        await route.continue()
      })

      try {
        await browser.goto(new URL('/inbox', app.baseUrl).href, {
          waitUntil: 'domcontentloaded',
        })
        let tapped = false
        await Promise.all([
          (async () => {
            await waitForHydration(browser, `[aria-label="Select ${label}"]`)
            await discard.tap()
            tapped = true
          })(),
          (async () => {
            // The server-rendered button already looks ready to tap.
            await expect(discard).toBeEnabled()
            expect(tapped).toBe(false)
            release()
          })(),
        ])
      } finally {
        release()
        await browser.unroute(clientEntry)
      }

      await expect(
        screen.getByRole('alertdialog', 'Discard 1 item?'),
      ).toBeVisible()
    },
  )
})
