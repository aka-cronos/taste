import { randomUUID } from 'node:crypto'
import type { Browser } from '@e2e-dev/web'
import { describe, test } from '@e2e-dev/web'
import type { Screen } from 'e2e'
import { expect } from 'e2e'

async function publishSyntheticImage(
  app: { open: (path: string) => Promise<void> },
  browser: Browser,
  screen: Screen,
  options: { height: number; label: string; width: number },
) {
  await app.open('/?add=true')
  await screen.getByRole('dialog', 'Add item').waitFor()
  await screen
    .getByRole('group', 'Item type')
    .getByRole('button', 'Image')
    .tap()

  await browser.evaluate(
    async ({ height, label, width }) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        throw new Error('Could not get 2D canvas context')
      }
      ctx.fillStyle = '#c2410c'
      ctx.fillRect(0, 0, width, height)
      // Paint a distinct center band and unique label so every run has a distinct image hash.
      ctx.fillStyle = '#fef3c7'
      ctx.fillRect(0, Math.floor(height * 0.4), width, Math.floor(height * 0.2))
      ctx.fillStyle = '#1c1917'
      ctx.font = 'bold 16px sans-serif'
      ctx.fillText(label, 8, Math.floor(height * 0.5))
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          value =>
            value ? resolve(value) : reject(new Error('toBlob returned null')),
          'image/png',
        )
      })
      const file = new File([blob], `${label}.png`, { type: 'image/png' })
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
    },
    { height: options.height, label: options.label, width: options.width },
  )

  await expect(screen.getByRole('img', 'Selected upload preview')).toBeVisible()
  await screen.getByRole('textbox', 'Description').fill(options.label)
  await screen.getByRole('button', 'Publish item').tap()
  await screen.getByRole('dialog', 'Add item').waitFor({ state: 'hidden' })
  await screen.getByRole('link', options.label).waitFor()
}

async function cardImageMetrics(browser: Browser, label: string) {
  return await browser.evaluate(async itemLabel => {
    const link = [...document.querySelectorAll('article a')].find(
      a => a.getAttribute('aria-label') === itemLabel,
    )
    const img = link?.querySelector('img')
    if (!img) {
      throw new Error(`Image missing for card "${itemLabel}"`)
    }
    if (!img.complete) {
      await new Promise<void>((resolve, reject) => {
        img.addEventListener('load', () => resolve(), { once: true })
        img.addEventListener('error', () => reject(new Error('Image failed')), {
          once: true,
        })
      })
    }
    const rect = img.getBoundingClientRect()
    const style = getComputedStyle(img)
    return {
      height: rect.height,
      naturalHeight: img.naturalHeight,
      naturalWidth: img.naturalWidth,
      objectFit: style.objectFit,
      objectPosition: style.objectPosition,
      width: rect.width,
    }
  }, label)
}

describe('tall card preview images (#70)', { session: 'owner' }, () => {
  test('crops images taller than 2:3 on gallery cards while leaving shorter images and detail view uncropped', async ({
    app,
    browser,
    screen,
  }) => {
    const run = randomUUID().slice(0, 8)
    const tallLabel = `Tall spine ${run}`
    const landscapeLabel = `Landscape ${run}`
    const portraitLabel = `Portrait 3:4 ${run}`

    // Book-spine aspect ratio (1:6), landscape (2:1), and normal portrait (3:4).
    await publishSyntheticImage(app, browser, screen, {
      height: 1200,
      label: tallLabel,
      width: 200,
    })
    await publishSyntheticImage(app, browser, screen, {
      height: 400,
      label: landscapeLabel,
      width: 800,
    })
    await publishSyntheticImage(app, browser, screen, {
      height: 800,
      label: portraitLabel,
      width: 600,
    })

    const tall = await cardImageMetrics(browser, tallLabel)
    const landscape = await cardImageMetrics(browser, landscapeLabel)
    const portrait = await cardImageMetrics(browser, portraitLabel)

    // Tall image (1:6) is capped at 2:3 (height = 1.5 * width), centered cover.
    expect(tall.width).toBeGreaterThan(0)
    expect(tall.height / tall.width).toBeCloseTo(1.5, 1)
    expect(tall.objectFit).toBe('cover')
    expect(tall.objectPosition).toBe('50% 50%')

    // Landscape (2:1) and 3:4 portrait render at their natural aspect ratios.
    expect(landscape.height / landscape.width).toBeCloseTo(0.5, 1)
    expect(portrait.height / portrait.width).toBeCloseTo(4 / 3, 1)

    // Opening the tall item shows the full uncropped image in item detail.
    await screen.getByRole('link', tallLabel).tap()
    await screen.getByRole('dialog', tallLabel).waitFor()
    await expect(
      screen.getByRole('dialog', tallLabel).getByRole('img', tallLabel),
    ).toBeVisible()
    const detail = await browser.evaluate(async itemLabel => {
      const dialog = document.querySelector('[role="dialog"]')
      const img = dialog?.querySelector<HTMLImageElement>(
        `img[alt="${itemLabel}"]`,
      )
      if (!img) {
        throw new Error('Detail image missing')
      }
      if (!img.complete) {
        await new Promise<void>(resolve =>
          img.addEventListener('load', () => resolve(), { once: true }),
        )
      }
      const rect = img.getBoundingClientRect()
      const style = getComputedStyle(img)
      return {
        height: rect.height,
        objectFit: style.objectFit,
        width: rect.width,
      }
    }, tallLabel)

    expect(detail.objectFit).toBe('contain')
    // Natural aspect ratio is 6:1, so height / width in detail is much taller than 1.5.
    expect(detail.height / detail.width).toBeGreaterThan(5)
  })
})
