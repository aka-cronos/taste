import { randomUUID } from 'node:crypto'
import type { Browser, WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { executeLocalSql } from './support/local-sql'
import { ownedTest } from './support/owned'
import { publishImage } from './support/publish-image'

async function cardImageMetrics(browser: Browser, label: string) {
  return await browser.evaluate(async itemLabel => {
    const link = [...document.querySelectorAll('article a')].find(
      a =>
        a.getAttribute('aria-label') === itemLabel &&
        a.getClientRects().length > 0,
    )
    const img = link?.querySelector('img')
    if (!img) {
      throw new Error(`Image missing for card "${itemLabel}"`)
    }
    img.loading = 'eager'
    await img.decode()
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
// width/height values or arbitrary link cover rows.
async function setImageFixture(
  app: WebApp,
  label: string,
  stored: boolean,
  link = false,
) {
  await executeLocalSql(
    app,
    `UPDATE item_media SET width = ${stored ? 200 : 'NULL'}, height = ${stored ? 1200 : 'NULL'} WHERE item_id = (SELECT id FROM items WHERE description = '${label}');${link ? ` UPDATE items SET type = 'link', source_url = 'https://example.com/${label}' WHERE description = '${label}';` : ''}`,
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
    const images = [
      ...document.querySelectorAll<HTMLImageElement>('article img'),
    ].filter(img => img.getClientRects().length > 0)
    await Promise.all(
      images.map(async img => {
        img.loading = 'eager'
        await img.decode()
      }),
    )
    await new Promise(requestAnimationFrame)
    return images.map(img => {
      const rect = img.getBoundingClientRect()
      return { ratio: rect.height / rect.width, x: rect.x }
    })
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
      ownedPaths.push(
        await publishImage({ app, browser, screen }, label, {
          height: 1200,
          width: 200,
        }),
      )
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
        const path = await publishImage(
          { app, browser, screen },
          `${prefix}-${image.name}`,
          image,
        )
        ownedPaths.push(path)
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
        const path = await publishImage({ app, browser, screen }, label, {
          height: 1200,
          width: 200,
        })
        ownedPaths.push(path)
        await setImageFixture(app, label, image.stored, image.link)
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
      ownedPaths.push(
        await publishImage({ app, browser, screen }, label, {
          height: 1200,
          width: 200,
        }),
      )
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
      ownedPaths.push(
        await publishImage({ app, browser, screen }, `${prefix}-spine`, {
          height: 1200,
          width: 200,
        }),
      )
      for (let i = 0; i < 16; i += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: One browser must complete each UI action in order.
        const path = await publishImage(
          { app, browser, screen },
          `${prefix}-${i}`,
          {
            height: 400,
            width: 800,
          },
        )
        ownedPaths.push(path)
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
