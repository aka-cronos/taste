import { randomUUID } from 'node:crypto'
import type { Browser } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { ownedTest, waitForItemInteractivity } from './support/owned'
import { publishNote } from './support/publish-note'

type ShareOutcome = 'success' | 'denied' | 'cancelled' | 'unavailable'

const stubPointer = (browser: Browser, coarse: boolean) =>
  browser.addInitScript(isCoarse => {
    const matchMedia = window.matchMedia.bind(window)
    window.matchMedia = query => {
      if (query === '(pointer: coarse)') {
        return matchMedia(isCoarse ? 'all' : 'not all')
      }
      if (query === '(pointer: fine)') {
        return matchMedia(isCoarse ? 'not all' : 'all')
      }
      return matchMedia(query)
    }
  }, coarse)

const stubShareAndClipboard = (
  browser: Browser,
  share: ShareOutcome,
  clipboardFails = false,
) =>
  browser.evaluate(
    ({ shareOutcome, failCopy }) => {
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value:
          shareOutcome === 'unavailable'
            ? undefined
            : (data: ShareData) => {
                document.documentElement.dataset.shareRequest =
                  JSON.stringify(data)
                if (shareOutcome === 'denied') {
                  return Promise.reject(
                    new DOMException('Denied', 'NotAllowedError'),
                  )
                }
                if (shareOutcome === 'cancelled') {
                  return Promise.reject(
                    new DOMException('Cancelled', 'AbortError'),
                  )
                }
                return Promise.resolve()
              },
      })
      Object.defineProperty(navigator.clipboard, 'writeText', {
        configurable: true,
        value: (url: string) => {
          document.documentElement.dataset.clipboardRequest = url
          if (failCopy) {
            return Promise.reject(new Error('Clipboard blocked'))
          }
          return Promise.resolve()
        },
      })
      return true
    },
    { failCopy: clipboardFails, shareOutcome: share },
  )

const requests = (browser: Browser) =>
  browser.evaluate(() => {
    const { clipboardRequest, shareRequest } = document.documentElement.dataset
    return {
      clipboard: clipboardRequest ?? null,
      share: shareRequest ? JSON.parse(shareRequest) : null,
    }
  })

const shareTest = ownedTest.extend<{
  item: { label: string; path: string; url: string }
}>({
  item: async ({ app, ownedPaths, screen }, use) => {
    const label = `Share verification ${randomUUID()}`
    const path = await publishNote({ app, screen }, label)
    ownedPaths.push(path)
    await use({ label, path, url: new URL(path, app.baseUrl).href })
  },
})

describe('share and copy item links', { session: 'owner' }, () => {
  shareTest(
    'shares with a coarse pointer and handles fallback and cancellation',
    async ({ app, browser, item, screen }) => {
      await stubPointer(browser, true)

      const outcomes: ShareOutcome[] = [
        'success',
        'denied',
        'unavailable',
        'cancelled',
      ]
      await outcomes.reduce(async (previous, outcome) => {
        await previous
        await app.open(item.path)
        await stubShareAndClipboard(browser, outcome)
        const share = screen.getByRole('button', 'Share')

        await share.tap()

        await expect(share).toHaveAttribute('title', 'Share')
        await expect(
          browser.locator('button[aria-label="Share"] .lucide-share-2'),
        ).toHaveCount(1)
        const copied = outcome === 'denied' || outcome === 'unavailable'
        const success = screen.getByText('Link copied.')
        if (copied) {
          await expect(success).toBeVisible()
        } else {
          await expect(success).toHaveCount(0)
        }
        await expect(screen.getByText('Could not copy the link.')).toHaveCount(
          0,
        )
        expect(await requests(browser)).toEqual({
          clipboard: copied ? item.url : null,
          share:
            outcome === 'unavailable'
              ? null
              : { title: item.label, url: item.url },
        })
      }, Promise.resolve())
    },
  )

  shareTest(
    'copies the item URL with a fine pointer even when Web Share is available',
    async ({ app, browser, item, screen }) => {
      await stubPointer(browser, false)
      await app.open(item.path)
      await waitForItemInteractivity(browser)
      await stubShareAndClipboard(browser, 'success')
      const copy = screen.getByRole('button', 'Copy link')

      await copy.tap()

      await expect(copy).toHaveAttribute('title', 'Copy link')
      await expect(
        browser.locator('button[aria-label="Copy link"] .lucide-link'),
      ).toHaveCount(1)
      await expect(screen.getByText('Link copied.')).toBeVisible()
      expect(await requests(browser)).toEqual({
        clipboard: item.url,
        share: null,
      })
    },
  )

  shareTest(
    'shows an error when the clipboard write fails in copy mode',
    async ({ app, browser, item, screen }) => {
      await stubPointer(browser, false)
      await app.open(item.path)
      await waitForItemInteractivity(browser)
      await stubShareAndClipboard(browser, 'success', true)

      await screen.getByRole('button', 'Copy link').tap()

      await expect(screen.getByText('Could not copy the link.')).toBeVisible()
      await expect(screen.getByText('Link copied.')).toHaveCount(0)
      expect(await requests(browser)).toEqual({
        clipboard: item.url,
        share: null,
      })
    },
  )
})
