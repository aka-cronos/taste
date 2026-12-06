import { randomUUID } from 'node:crypto'
import type { Browser } from '@e2e-dev/web'
import { describe, test } from '@e2e-dev/web'
import { expect } from 'e2e'

const referenceTest = test.extend<{ label: string }>({
  label: async ({ app, screen }, use) => {
    const label = `Verification 110 ${randomUUID()} ${'LongTitle'.repeat(30)}`
    await app.open('/?add=true')
    await screen.getByRole('dialog', 'Add item').waitFor()
    await screen
      .getByRole('group', 'Item type')
      .getByRole('button', 'Note')
      .tap()
    await screen
      .getByRole('textbox', 'Note')
      .fill('Synthetic verification 110 note.')
    await screen.getByRole('textbox', 'Description').fill(label)
    await screen.getByRole('button', 'Publish item').tap()
    await screen.getByRole('dialog', 'Add item').waitFor({ state: 'hidden' })
    await screen.getByRole('link', label).waitFor()
    await use(label)
  },
})

const shareStyle = async (browser: Browser, label: string) =>
  await browser.evaluate(itemLabel => {
    const card = [...document.querySelectorAll('article')].find(
      article =>
        article.querySelector('a')?.getAttribute('aria-label') === itemLabel,
    )
    const button = card?.querySelector('button')
    if (!button?.parentElement) {
      throw new Error('Card share button is missing')
    }
    return {
      opacity: getComputedStyle(button.parentElement).opacity,
      pointerEvents: getComputedStyle(button).pointerEvents,
      shadow: getComputedStyle(button).boxShadow,
    }
  }, label)

describe('no-restyle user paths', { session: 'owner' }, () => {
  test('the image drop zone opens the file picker', async ({
    app,
    browser,
    screen,
  }) => {
    await app.open('/?add=true')
    await screen.getByRole('dialog', 'Add item').waitFor()
    await screen
      .getByRole('group', 'Item type')
      .getByRole('button', 'Image')
      .tap()
    await browser.evaluate(() => {
      const input =
        document.querySelector<HTMLInputElement>('input[type="file"]')
      if (!input) {
        throw new Error('Image file input is missing')
      }
      input.addEventListener(
        'click',
        () => input.setAttribute('data-picker-opened', 'true'),
        { once: true },
      )
      return true
    })

    await screen
      .getByRole('button', 'Drop an image here or choose a file')
      .tap()

    await expect(browser.locator('input[type="file"]')).toHaveAttribute(
      'data-picker-opened',
      'true',
    )
  })

  test('the image drop zone accepts a dropped file', async ({
    app,
    browser,
    screen,
  }) => {
    await app.open('/?add=true')
    await screen.getByRole('dialog', 'Add item').waitFor()
    await screen
      .getByRole('group', 'Item type')
      .getByRole('button', 'Image')
      .tap()

    await browser.evaluate(() => {
      const binary = atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=',
      )
      const file = new File(
        [Uint8Array.from(binary, c => c.charCodeAt(0))],
        'verification110.png',
        { type: 'image/png' },
      )
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(file)
      const button = [...document.querySelectorAll('button')].find(
        b => b.textContent === 'Drop an image here or choose a file',
      )
      if (!button) {
        throw new Error('Image drop zone is missing')
      }
      button.dispatchEvent(
        new DragEvent('dragover', {
          bubbles: true,
          cancelable: true,
          dataTransfer,
        }),
      )
      button.dispatchEvent(
        new DragEvent('drop', {
          bubbles: true,
          cancelable: true,
          dataTransfer,
        }),
      )
      return true
    })

    await expect(
      screen.getByRole('img', 'Selected upload preview'),
    ).toBeVisible()
    await expect(screen.getByText('verification110.png')).toBeVisible()
  })

  referenceTest(
    'the share button appears on hover and copies the item link without a shadow',
    async ({ browser, label, screen }) => {
      const card = screen
        .getByRole('article')
        .filter({ has: screen.getByRole('link', label) })
      const href = await screen.getByRole('link', label).getAttribute('href')
      await browser.mouse.move(0, 0)
      await expect
        .poll(async () => (await shareStyle(browser, label)).opacity)
        .toBe('0')
      await browser.evaluate(() => {
        Object.defineProperty(navigator.clipboard, 'writeText', {
          configurable: true,
          value: async (value: string) =>
            document.documentElement.setAttribute('data-shared-url', value),
        })
        return true
      })

      await screen.getByRole('link', label).hover()
      await expect
        .poll(async () => (await shareStyle(browser, label)).opacity)
        .toBe('1')
      const style = await shareStyle(browser, label)
      await card.getByRole('button', 'Share').tap()

      expect(style.pointerEvents).toBe('auto')
      expect(style.shadow).toBe('none')
      await expect(browser.locator('html')).toHaveAttribute(
        'data-shared-url',
        new URL(href ?? '', await browser.url()).href,
      )
      await expect(screen.getByText('Link copied.')).toBeVisible()
    },
  )

  referenceTest(
    'the share button appears on keyboard focus and is keyboard clickable',
    async ({ browser, label, screen }) => {
      const share = screen
        .getByRole('article')
        .filter({ has: screen.getByRole('link', label) })
        .getByRole('button', 'Share')
      await browser.mouse.move(0, 0)
      await browser.evaluate(() => {
        Object.defineProperty(navigator.clipboard, 'writeText', {
          configurable: true,
          value: async () => undefined,
        })
        return true
      })

      await screen.getByRole('link', label).press('Tab')
      await expect(share).toBeFocused()
      await expect
        .poll(async () => (await shareStyle(browser, label)).opacity)
        .toBe('1')
      await share.press('Enter')

      await expect(share).toBeFocused()
      await expect(screen.getByText('Link copied.')).toBeVisible()
    },
  )

  referenceTest(
    'the gallery drawer truncates a long title',
    async ({ browser, label, screen }) => {
      await browser.setViewport({ height: 800, width: 1280 })

      await screen.getByRole('link', label).tap()
      await screen.getByRole('dialog', label).waitFor()
      const title = await browser.evaluate(() => {
        const heading = document.querySelector<HTMLElement>(
          '[data-slot="drawer-title"]',
        )
        if (!heading) {
          throw new Error('Drawer title is missing')
        }
        return {
          clientWidth: heading.clientWidth,
          overflow: getComputedStyle(heading).overflow,
          scrollWidth: heading.scrollWidth,
          textOverflow: getComputedStyle(heading).textOverflow,
          whiteSpace: getComputedStyle(heading).whiteSpace,
        }
      })

      expect(title.scrollWidth).toBeGreaterThan(title.clientWidth)
      expect(title.overflow).toBe('hidden')
      expect(title.textOverflow).toBe('ellipsis')
      expect(title.whiteSpace).toBe('nowrap')
      await expect(screen.getByRole('heading', label)).toHaveText(label)
    },
  )
})
