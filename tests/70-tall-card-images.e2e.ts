import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { Browser } from '@e2e-dev/web'
import { describe, test } from '@e2e-dev/web'
import type { Screen } from 'e2e'
import { expect } from 'e2e'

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
        await screen.getByRole('button', 'Delete item').tap()
        await screen.getByRole('button', 'Delete permanently').tap()
        await screen.getByRole('button', 'Add item').waitFor()
        await removeNext(index + 1)
      }
      await removeNext(0)
    }
  },
})

async function publishSyntheticImage(
  app: { open: (path: string) => Promise<void> },
  browser: Browser,
  screen: Screen,
  ownedPaths: string[],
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
      ctx.fillText(label, 8, Math.floor(height * 0.5), width - 16)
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
  const link = screen.getByRole('link', options.label)
  await link.waitFor()
  const path = await link.getAttribute('href')
  if (!path) {
    throw new Error(`Published image "${options.label}" has no detail link`)
  }
  ownedPaths.push(path)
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
      storedWidth: img.getAttribute('width'),
      storedHeight: img.getAttribute('height'),
      naturalHeight: img.naturalHeight,
      naturalWidth: img.naturalWidth,
      objectFit: style.objectFit,
      objectPosition: style.objectPosition,
      width: rect.width,
    }
  }, label)
}

// Update local D1 directly because the upload form cannot set stored
// image_width/image_height values or arbitrary link cover rows.
function setImageFixture(label: string, stored: boolean, link = false) {
  execFileSync(
    'pnpm',
    [
      'exec',
      'wrangler',
      'd1',
      'execute',
      'DB',
      '--local',
      '--command',
      `UPDATE items SET image_width = ${stored ? 200 : 'NULL'}, image_height = ${stored ? 1200 : 'NULL'}${link ? `, type = 'link', source_url = 'https://example.com/${label}'` : ''} WHERE description = '${label}';`,
    ],
    { stdio: 'pipe' },
  )
}

function expectCapped(metrics: Awaited<ReturnType<typeof cardImageMetrics>>) {
  expect(metrics.width).toBeGreaterThan(0)
  expect(metrics.naturalHeight / metrics.naturalWidth).toBe(6)
  expect(metrics.height / metrics.width).toBeCloseTo(1.5, 1)
  expect(metrics.objectFit).toBe('cover')
  expect(metrics.objectPosition).toBe('50% 50%')
}

async function galleryMetrics(browser: Browser) {
  return await browser.evaluate(async () => {
    await Promise.all(
      [...document.querySelectorAll<HTMLImageElement>('article img')].map(
        async img => {
          img.loading = 'eager'
          await img.decode()
        },
      ),
    )
    await new Promise(requestAnimationFrame)
    return [...document.querySelectorAll<HTMLImageElement>('article img')].map(
      img => {
        const rect = img.getBoundingClientRect()
        return { ratio: rect.height / rect.width, x: rect.x }
      },
    )
  })
}

function countColumns(xs: number[], tolerancePx = 4) {
  const sorted = [...xs].sort((a, b) => a - b)
  const columns: number[] = []
  for (const x of sorted) {
    const last = columns.at(-1)
    if (last === undefined || x - last > tolerancePx) {
      columns.push(x)
    }
  }
  return columns.length
}

describe('tall card preview images (#70)', { session: 'owner' }, () => {
  ownedTest(
    'reproduces the 1:6 book-spine preview without stretching its card',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Spine-${randomUUID()}`
      await publishSyntheticImage(app, browser, screen, ownedPaths, {
        height: 1200,
        label,
        width: 200,
      })
      await app.open(`/?q=${label}`)
      expectCapped(await cardImageMetrics(browser, label))
    },
  )

  ownedTest(
    'A card image taller than 2:3 is cropped to 2:3, centered; shorter images are unchanged.',
    async ({ app, browser, ownedPaths, screen }) => {
      const prefix = `Ratios-${randomUUID()}`
      const cases = [
        { height: 1200, width: 200, name: 'tall', ratio: 1.5 },
        { height: 400, width: 800, name: 'landscape', ratio: 0.5 },
        { height: 600, width: 600, name: 'square', ratio: 1 },
        { height: 800, width: 600, name: 'portrait', ratio: 4 / 3 },
        { height: 600, width: 400, name: 'boundary', ratio: 1.5 },
      ]
      for (const image of cases) {
        // biome-ignore lint/performance/noAwaitInLoops: One browser must complete each UI action in order.
        await publishSyntheticImage(app, browser, screen, ownedPaths, {
          ...image,
          label: `${prefix}-${image.name}`,
        })
      }
      await app.open(`/?q=${prefix}`)
      for (const image of cases) {
        // biome-ignore lint/performance/noAwaitInLoops: One browser must complete each UI action in order.
        const metrics = await cardImageMetrics(
          browser,
          `${prefix}-${image.name}`,
        )
        expect(metrics.height / metrics.width).toBeCloseTo(image.ratio, 1)
        if (image.name === 'tall') {
          expectCapped(metrics)
        }
      }
    },
  )

  ownedTest(
    'Image items and link covers behave the same.',
    async ({ app, browser, ownedPaths, screen }) => {
      const prefix = `Covers-${randomUUID()}`
      const cases = [
        { name: 'image-null', stored: false, link: false },
        { name: 'image-stored', stored: true, link: false },
        { name: 'link-null', stored: false, link: true },
        { name: 'link-stored', stored: true, link: true },
      ]
      for (const image of cases) {
        const label = `${prefix}-${image.name}`
        // biome-ignore lint/performance/noAwaitInLoops: One browser must complete each UI action in order.
        await publishSyntheticImage(app, browser, screen, ownedPaths, {
          height: 1200,
          width: 200,
          label,
        })
        setImageFixture(label, image.stored, image.link)
      }
      await app.open(`/?q=${prefix}`)
      const metrics: Awaited<ReturnType<typeof cardImageMetrics>>[] = []
      for (const image of cases) {
        const label = `${prefix}-${image.name}`
        // biome-ignore lint/performance/noAwaitInLoops: One browser must complete each UI action in order.
        metrics.push(await cardImageMetrics(browser, label))
        const metric = metrics.at(-1)
        expect(metric?.storedWidth).toBe(image.stored ? '200' : null)
        expect(metric?.storedHeight).toBe(image.stored ? '1200' : null)
        if (image.link) {
          await expect(
            screen.getByRole('link', label).getByText('example.com'),
          ).toBeVisible()
        }
      }
      for (const metric of metrics) {
        expectCapped(metric)
      }
    },
  )

  ownedTest(
    'The full uncropped image is still visible in the item detail.',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Detail-${randomUUID()}`
      await publishSyntheticImage(app, browser, screen, ownedPaths, {
        height: 1200,
        width: 200,
        label,
      })
      await screen.getByRole('link', label).tap()
      await screen.getByRole('dialog', label).waitFor()
      await expect(
        screen.getByRole('dialog', label).getByRole('img', label),
      ).toBeVisible()
      const detail = await browser.evaluate(async () => {
        const img = document.querySelector<HTMLImageElement>(
          '[role="dialog"] img',
        )
        if (!img) {
          throw new Error('Detail image missing')
        }
        await img.decode()
        const rect = img.getBoundingClientRect()
        return {
          ratio: rect.height / rect.width,
          fit: getComputedStyle(img).objectFit,
        }
      })
      expect(detail.fit).toBe('contain')
      expect(detail.ratio).toBeCloseTo(6, 1)
    },
  )

  ownedTest(
    'With the book-spine item from the screenshot, the gallery no longer has one stretched column.',
    async ({ app, browser, ownedPaths, screen }) => {
      const prefix = `Columns-${randomUUID()}`
      await browser.setViewport({ width: 1440, height: 1000 })
      await publishSyntheticImage(app, browser, screen, ownedPaths, {
        height: 1200,
        width: 200,
        label: `${prefix}-spine`,
      })
      for (let i = 0; i < 16; i += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: One browser must complete each UI action in order.
        await publishSyntheticImage(app, browser, screen, ownedPaths, {
          height: 400,
          width: 800,
          label: `${prefix}-${i}`,
        })
      }
      await app.open(`/?q=${prefix}`)
      const metrics = await galleryMetrics(browser)
      expect(metrics).toHaveLength(17)
      expect(countColumns(metrics.map(image => image.x))).toBe(5)
      for (const image of metrics) {
        expect(image.ratio).toBeLessThanOrEqual(1.52)
      }
      expectCapped(await cardImageMetrics(browser, `${prefix}-spine`))
    },
  )
})
