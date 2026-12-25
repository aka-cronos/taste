import { randomUUID } from 'node:crypto'
import type { Browser, WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'
import { clientEntry, holdResponse } from './support/hydration'
import { executeLocalSql } from './support/local-sql'
import { callTool, mcpAccessToken, toolData } from './support/mcp'
import { file } from './support/media-file'
import {
  ownedInboxWriterTest,
  ownedTest,
  waitForItemInteractivity,
} from './support/owned'
import { publishImage } from './support/publish-image'

const loadOriginal = /Load original \(/u
const mediaRequests = /\/media\/items\//u
const webpPrefix = /^data:image\/webp;base64,/u
const idOf = (path: string) => path.replace('/items/', '')

async function storedMedia(app: WebApp, id: string) {
  return await executeLocalSql(
    app,
    `SELECT position, placeholder, placeholder_at, preview_key, display_key FROM item_media WHERE item_id = '${id}' ORDER BY position`,
  )
}

async function assertPlaceholders(
  browser: Browser,
  rows: Awaited<ReturnType<typeof storedMedia>>,
) {
  const placeholders = rows.map(row => z.string().parse(row.placeholder))
  for (const placeholder of placeholders) {
    expect(placeholder).toMatch(webpPrefix)
    expect(placeholder.length).toBeLessThanOrEqual(600)
  }
  const sizes = await browser.evaluate(
    async urls =>
      Promise.all(
        urls.map(async url => {
          const img = new Image()
          img.src = url
          await img.decode()
          return Math.max(img.naturalWidth, img.naturalHeight)
        }),
      ),
    placeholders,
  )
  for (const size of sizes) {
    expect(size).toBeGreaterThan(0)
    expect(size).toBeLessThanOrEqual(16)
  }
}

const syntheticImage = { height: 1600, width: 2400 }

async function holdResponses(browser: Browser, pattern: RegExp | string) {
  const { pending, release } = holdResponse()
  await browser.route(pattern, async route => {
    await pending
    await route.continue()
  })
  return async () => {
    release()
    await browser.unroute(pattern)
  }
}

function imageState(browser: Browser, selector: string) {
  return browser.evaluate(query => {
    const img = [...document.querySelectorAll<HTMLImageElement>(query)].find(
      node => node.getBoundingClientRect().width > 0,
    )
    const box = img?.parentElement
    if (!(img && box)) {
      throw new Error('Image box is missing')
    }
    const { x, y, width, height } = box.getBoundingClientRect()
    const placeholder = box.querySelector('[data-placeholder]')
    const style = getComputedStyle(img)
    return {
      background: getComputedStyle(box).backgroundColor,
      blur: placeholder ? getComputedStyle(placeholder).filter : null,
      clip: getComputedStyle(box).overflow,
      inlineImage: placeholder
        ? getComputedStyle(placeholder).backgroundImage.startsWith(
            'url("data:image/webp;base64,',
          )
        : false,
      hydrated: Object.keys(img).some(key => key.startsWith('__reactProps$')),
      loaded: img.complete && img.naturalWidth > 0,
      opacity: style.opacity,
      rect: { height, width, x, y },
      transition: style.transitionDuration,
      transitionProperty: style.transitionProperty,
      faded: img.hasAttribute('data-opacity-transition'),
    }
  }, selector)
}

const imageIn = (path: string) => `img[src^="/media/items/${idOf(path)}"]`

async function observeLoad(
  { app, browser }: { app: WebApp; browser: Browser },
  selector: string,
  trigger: () => Promise<unknown>,
  label: string,
  pattern = mediaRequests,
) {
  const release = await holdResponses(browser, pattern)
  const state = () => imageState(browser, selector)
  let during: Awaited<ReturnType<typeof state>>
  try {
    await trigger()
    await browser.locator(selector).first().waitFor({ state: 'attached' })
    await browser.evaluate(async () => {
      await document.fonts.ready
      return true
    })
    await expect.poll(async () => (await state()).opacity).toBe('0')
    during = await state()
    await browser.evaluate(query => {
      const img = [...document.querySelectorAll<HTMLImageElement>(query)].find(
        node => node.getBoundingClientRect().width > 0,
      )
      img?.addEventListener('transitionrun', event => {
        if (event.propertyName === 'opacity') {
          img.setAttribute('data-opacity-transition', '')
        }
      })
      return true
    }, selector)
    await app.screenshot(`${label}-waiting`)
  } finally {
    await release()
  }
  await expect
    .poll(async () => {
      const { loaded, opacity } = await state()
      return loaded && opacity === '1'
    })
    .toBe(true)
  const after = await state()
  await app.screenshot(`${label}-loaded`)
  return { after, during }
}

describe('Image placeholders', { session: 'owner' }, () => {
  ownedInboxWriterTest(
    'A newly saved image gets a placeholder of a few hundred bytes',
    async ({ app, browser, ownedPaths, screen }) => {
      const pngPath = await publishImage(
        { app, browser, screen },
        `Manual placeholder ${randomUUID()}`,
        { height: 900, width: 1200 },
      )
      ownedPaths.push(pngPath)
      const gif = file('image/gif')
      const gifPath = await publishImage(
        { app, browser, screen },
        `GIF placeholder ${randomUUID()}`,
        {
          bytes: [...Buffer.from(gif.base64, 'base64')],
          mime: gif.contentType,
        },
      )
      ownedPaths.push(gifPath)

      const pngs = await browser.evaluate(() => {
        const canvas = document.createElement('canvas')
        canvas.width = 120
        canvas.height = 100
        const context = canvas.getContext('2d')
        if (!context) {
          throw new Error('Could not create canvas')
        }
        return ['coral', 'teal'].map(color => {
          context.fillStyle = color
          context.fillRect(0, 0, 120, 100)
          context.fillStyle = 'black'
          context.fillText(crypto.randomUUID(), 2, 50)
          return {
            base64: canvas.toDataURL('image/png').split(',')[1] ?? '',
            contentType: 'image/png',
          }
        })
      })
      const token = await mcpAccessToken({ app, browser, screen })
      const saved = z.object({ item: z.object({ id: z.string() }) }).parse(
        toolData(
          await callTool(app, token, 'save_item', {
            description:
              'Two colored PNG samples and a GIF on a flat background.',
            media: [...pngs, file('image/gif')],
            title: `MCP placeholders ${randomUUID()}`,
            type: 'image',
          }),
        ),
      )
      ownedPaths.push(`/items/${saved.item.id}`)

      const manual = await storedMedia(app, idOf(pngPath))
      const animated = await storedMedia(app, idOf(gifPath))
      const mcp = await storedMedia(app, saved.item.id)
      expect(manual).toHaveLength(1)
      expect(animated).toHaveLength(1)
      expect(mcp.map(row => row.position)).toEqual([0, 1, 2])
      await assertPlaceholders(browser, [...manual, ...animated, ...mcp])
      await app.open(`/items/${saved.item.id}`)
      await expect(browser.locator('[data-placeholder]')).toHaveCount(1)
      await app.screenshot('01-mcp-cover')
    },
  )

  ownedInboxWriterTest(
    'On a cold load, cards show the blurred placeholder at the final size and fade in without layout shift',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Cold placeholder ${randomUUID()}`
      const path = await publishImage(
        { app, browser, screen },
        label,
        syntheticImage,
      )
      ownedPaths.push(path)
      const selector = imageIn(path)
      const open = (url: string) => () =>
        browser.goto(url, { waitUntil: 'domcontentloaded' })
      const gallery = await observeLoad(
        { app, browser },
        selector,
        open(`/?q=${encodeURIComponent(label)}`),
        '02-gallery',
      )
      const detail = await observeLoad(
        { app, browser },
        selector,
        open(path),
        '02-detail',
      )
      const original = await observeLoad(
        { app, browser },
        selector,
        () => screen.getByRole('button', loadOriginal).tap(),
        '02-original',
        new RegExp(`/media/items/${idOf(path)}$`, 'u'),
      )

      await waitForItemInteractivity(browser)
      await screen.getByRole('button', 'Move to inbox').tap()
      await expect(
        screen.getByText('Inbox · only you can see this'),
      ).toBeVisible()
      const inbox = await observeLoad(
        { app, browser },
        selector,
        open('/inbox'),
        '02-inbox',
      )

      for (const { after, during } of [gallery, detail, original, inbox]) {
        expect(during.loaded).toBe(false)
        expect(during.inlineImage).toBe(true)
        expect(during.blur).toContain('blur(')
        expect(during.clip).toBe('hidden')
        expect(during.rect.width).toBeGreaterThan(0)
        expect(during.rect.height).toBeGreaterThan(0)
        expect(after.rect).toEqual(during.rect)
        expect(after.transition).toBe('0.2s')
        expect(after.faded).toBe(true)
      }
      expect(inbox.during.rect.width).toBe(80)
      expect(inbox.during.rect.height).toBe(80)
    },
  )

  ownedTest(
    'Images already loaded before hydration show immediately',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Early image ${randomUUID()}`
      const path = await publishImage(
        { app, browser, screen },
        label,
        syntheticImage,
      )
      ownedPaths.push(path)
      const selector = imageIn(path)
      const release = await holdResponses(browser, clientEntry)
      try {
        await browser.goto(path, { waitUntil: 'domcontentloaded' })
        await browser.locator(selector).waitFor()
        await expect
          .poll(async () => (await imageState(browser, selector)).loaded)
          .toBe(true)
        expect(await imageState(browser, selector)).toMatchObject({
          hydrated: false,
          opacity: '1',
        })
        await browser.evaluate(query => {
          const img = document.querySelector(query)
          if (!img) {
            throw new Error('SSR image is missing')
          }
          img.addEventListener('transitionrun', () => {
            img.setAttribute('data-transition-observed', '')
          })
          return true
        }, selector)
        await app.screenshot('03-before-hydration')
      } finally {
        await release()
      }
      await waitForItemInteractivity(browser)
      expect(await imageState(browser, selector)).toMatchObject({
        hydrated: true,
        opacity: '1',
      })
      await expect(
        browser.locator(`${selector}[data-transition-observed]`),
      ).toHaveCount(0)
      await app.screenshot('03-after-hydration')
    },
  )

  ownedTest(
    'Reduced motion swaps without fading',
    async ({ app, browser, ownedPaths, screen }) => {
      const path = await publishImage(
        { app, browser, screen },
        `Reduced motion ${randomUUID()}`,
        syntheticImage,
      )
      ownedPaths.push(path)
      await browser.emulateMedia({ reducedMotion: 'reduce' })
      const result = await observeLoad(
        { app, browser },
        imageIn(path),
        () => browser.goto(path, { waitUntil: 'domcontentloaded' }),
        '04-reduced-motion',
      )
      expect(result.during.inlineImage).toBe(true)
      expect(result.after.transitionProperty).toBe('none')
      expect(result.after.faded).toBe(false)
    },
  )

  ownedTest(
    'Above-the-fold gallery images load eagerly and the rest stay lazy',
    async ({ app, browser }) => {
      const prefix = `eager${randomUUID().replaceAll('-', '')}`
      const values = Array.from({ length: 16 }, (_, index) => {
        const id = `${prefix}-${index}`
        const order = 16 - index
        return `('${id}', '${prefix}', 'link', 'manual', 'published', ${order}, ${order}, ${order})`
      })
      const route = new RegExp(`/media/items/${prefix}-`, 'u')
      const gif = file('image/gif')
      await browser.route(route, request =>
        request.fulfill({
          body: Buffer.from(gif.base64, 'base64'),
          headers: { 'content-type': gif.contentType },
        }),
      )
      try {
        await executeLocalSql(
          app,
          `INSERT INTO items (id, description, type, origin, status, created_at, updated_at, published_at) VALUES ${values.join(',')};
          INSERT INTO item_media (item_id, position, file_key, content_type, width, height, variants_at, placeholder_at)
          SELECT id, 0, 'items/' || id, 'image/gif', 120, 150, 1, 1 FROM items WHERE id GLOB '${prefix}-*';
          UPDATE items SET type = 'image', image_key = 'items/' || id WHERE id GLOB '${prefix}-*';`,
        )
        for (const width of [390, 800, 1100, 1400]) {
          // biome-ignore lint/performance/noAwaitInLoops: the same browser checks each responsive layout in turn
          await browser.setViewport({ height: 900, width })
          await browser.goto(`/?q=${prefix}`, { waitUntil: 'domcontentloaded' })
          const loading = await browser.evaluate(key => {
            const visible = [
              ...document.querySelectorAll<HTMLImageElement>(
                `article img[src*="${key}"]`,
              ),
            ].filter(img => img.getBoundingClientRect().width > 0)
            return Object.fromEntries(
              visible.map(img => [img.getAttribute('src'), img.loading]),
            )
          }, prefix)
          await app.screenshot(`05-gallery-${width}px`)
          expect(loading).toEqual(
            Object.fromEntries(
              Array.from({ length: 16 }, (_, index) => [
                `/media/items/${prefix}-${index}`,
                index < 12 ? 'eager' : 'lazy',
              ]),
            ),
          )
        }
      } finally {
        await browser.unroute(route)
        await executeLocalSql(
          app,
          `DELETE FROM items WHERE id GLOB '${prefix}-*';`,
        )
      }
    },
  )

  ownedTest(
    'Items without a placeholder show a grey box and then the image',
    async ({ app, browser, ownedPaths, screen }) => {
      const path = await publishImage(
        { app, browser, screen },
        `Grey fallback ${randomUUID()}`,
        syntheticImage,
      )
      ownedPaths.push(path)
      await executeLocalSql(
        app,
        `UPDATE item_media SET placeholder = NULL WHERE item_id = '${idOf(path)}';`,
      )
      const result = await observeLoad(
        { app, browser },
        imageIn(path),
        () => browser.goto(path, { waitUntil: 'domcontentloaded' }),
        '06-fallback',
      )
      const muted = await browser.evaluate(() => {
        const sample = document.createElement('div')
        sample.className = 'bg-muted'
        document.body.appendChild(sample)
        const color = getComputedStyle(sample).backgroundColor
        sample.remove()
        return color
      })
      expect(result.during.blur).toBeNull()
      expect(result.during.background).toBe(muted)
      expect(result.after.rect).toEqual(result.during.rect)
    },
  )

  ownedTest(
    'The backfill adds placeholders to existing items and is safe to re-run',
    async ({ app, browser, ownedPaths, screen }) => {
      const path = await publishImage(
        { app, browser, screen },
        `Backfill placeholder ${randomUUID()}`,
        syntheticImage,
      )
      ownedPaths.push(path)
      const id = idOf(path)
      const before = await storedMedia(app, id)
      await executeLocalSql(
        app,
        `UPDATE item_media SET placeholder = NULL, placeholder_at = NULL WHERE item_id = '${id}';`,
      )
      const runBatch = async (cursor: string) =>
        z
          .object({
            failed: z.array(z.string()),
            next: z.string().nullable(),
            processed: z.number(),
          })
          .parse(
            JSON.parse(
              await browser.evaluate(async position => {
                const response = await fetch(
                  `/api/image-variants?after=${encodeURIComponent(position)}`,
                  { method: 'POST' },
                )
                if (!response.ok) {
                  throw new Error(`Backfill returned HTTP ${response.status}`)
                }
                return await response.text()
              }, cursor),
            ),
          )
      let next: string | null = ''
      let processed = 0
      for (
        let batchIndex = 0;
        next !== null && batchIndex < 50;
        batchIndex += 1
      ) {
        // biome-ignore lint/performance/noAwaitInLoops: the endpoint returns each successive cursor
        const batch = await runBatch(next)
        expect(batch.failed).toEqual([])
        processed += batch.processed
        ;({ next } = batch)
      }
      expect(next).toBeNull()
      const after = await storedMedia(app, id)
      expect(processed).toBeGreaterThanOrEqual(1)
      await assertPlaceholders(browser, after)
      expect(after[0]?.preview_key).toBe(before[0]?.preview_key)
      expect(after[0]?.display_key).toBe(before[0]?.display_key)
      await expect
        .poll(() => runBatch(''))
        .toEqual({ failed: [], next: null, processed: 0 })
      expect(await storedMedia(app, id)).toEqual(after)
      await app.open(path)
      await expect(browser.locator('[data-placeholder]')).toHaveCount(1)
      await app.screenshot('07-backfill')
    },
  )
})
