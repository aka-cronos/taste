import { randomUUID } from 'node:crypto'
import type { Browser, WebApp, WebFixtures } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { expect } from 'e2e'
import { z } from 'zod'
import { runBackfill, runBackfillBatch } from './support/backfill'
import { clientEntry, holdResponses } from './support/hydration'
import { executeLocalSql } from './support/local-sql'
import {
  callTool,
  mcpAccessToken,
  savedItemIdSchema,
  toolData,
} from './support/mcp'
import { file } from './support/media-file'
import {
  deleteItemFromPage,
  idOf,
  openDiscardingDraft,
  ownedInboxWriterTest,
  ownedTest,
  waitForItemInteractivity,
} from './support/owned'
import { publishImage } from './support/publish-image'

type Ui = Pick<TestFixtures & WebFixtures, 'app' | 'browser' | 'screen'>

const LOAD_ORIGINAL = /Load original \(/u
const MEDIA_REQUESTS = /\/media\/items\//u
const WEBP_PREFIX = /^data:image\/webp;base64,/u
const LARGE_PNG = { height: 1600, width: 2400 }

// Minimal 1x1 lossless WebP (34 bytes); re-encoding cannot shrink it.
const TINY_WEBP = [
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56,
  0x50, 0x38, 0x4c, 0x0d, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00, 0x10, 0x07,
  0x10, 0x11, 0x11, 0x88, 0x88, 0xfe, 0x07, 0x00,
]

async function storedMedia(app: WebApp, id: string) {
  return await executeLocalSql(
    app,
    `SELECT position, placeholder, placeholder_at, preview_key, display_key
     FROM item_media WHERE item_id = '${id}' ORDER BY position`,
  )
}

async function bothVariantPaths(app: WebApp, id: string) {
  const [row] = await storedMedia(app, id)
  const preview = row?.preview_key ? `/media/${row.preview_key}` : null
  const display = row?.display_key ? `/media/${row.display_key}` : null
  if (!(display && preview)) {
    throw new Error(`Item ${id} has no variants`)
  }
  return { display, preview }
}

async function assertPlaceholders(
  browser: Browser,
  rows: Awaited<ReturnType<typeof storedMedia>>,
) {
  const placeholders = rows.map(row => z.string().parse(row.placeholder))
  for (const placeholder of placeholders) {
    expect(placeholder).toMatch(WEBP_PREFIX)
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
      faded: img.hasAttribute('data-opacity-transition'),
      hydrated: Object.keys(img).some(key => key.startsWith('__reactProps$')),
      inlineImage: placeholder
        ? getComputedStyle(placeholder).backgroundImage.startsWith(
            'url("data:image/webp;base64,',
          )
        : false,
      loaded: img.complete && img.naturalWidth > 0,
      opacity: style.opacity,
      rect: { height, width, x, y },
      transition: style.transitionDuration,
      transitionProperty: style.transitionProperty,
    }
  }, selector)
}

/** Checks that clicking the image drop zone opens the file picker. */
async function expectDropZoneOpensPicker({ app, browser, screen }: Ui) {
  await app.open('/?add=true')
  const dialog = screen.getByRole('dialog', 'Add item')
  await dialog.waitFor()
  await dialog
    .getByRole('group', 'Item type')
    .getByRole('button', 'Image')
    .tap()
  const input = browser.locator('input[type="file"]')
  await input.waitFor({ state: 'attached' })
  await browser.evaluate(() => {
    const node = document.querySelector('input[type="file"]')
    if (!node) {
      throw new Error('Image file input is missing')
    }
    node.addEventListener(
      'click',
      () => node.setAttribute('data-picker-opened', 'true'),
      { once: true },
    )
    return true
  })
  await dialog.getByRole('button', 'Drop an image here or choose a file').tap()
  await expect(input).toHaveAttribute('data-picker-opened', 'true')
  // Choosing Image left the form dirty.
  await openDiscardingDraft({ app, browser }, '/')
}

const imageIn = (path: string) => `img[src^="/media/items/${idOf(path)}"]`

async function observeLoad(
  browser: Browser,
  selector: string,
  trigger: () => Promise<unknown>,
  pattern = MEDIA_REQUESTS,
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
  } finally {
    await release()
  }
  await expect
    .poll(async () => {
      const { loaded, opacity } = await state()
      return loaded && opacity === '1'
    })
    .toBe(true)
  return { after: await state(), during }
}

describe('Image variants, placeholders, and backfill', {
  session: 'owner',
}, () => {
  ownedInboxWriterTest(
    'opens the file picker from the drop zone, generates WebP variants and <=600B placeholders for large PNGs and MCP media, leaves tiny WebP and GIF originals untouched',
    async ({ app, browser, ownedPaths, screen }) => {
      await expectDropZoneOpensPicker({ app, browser, screen })

      const pngPath = await publishImage(
        { app, browser, screen },
        `Pipeline PNG ${randomUUID().slice(0, 8)}`,
        LARGE_PNG,
      )
      ownedPaths.push(pngPath)
      const pngId = idOf(pngPath)
      const variants = await bothVariantPaths(app, pngId)

      const stats = await browser.evaluate(
        async paths => {
          const [orig, prev, disp] = await Promise.all([
            fetch(paths.original),
            fetch(paths.preview),
            fetch(paths.display),
          ])
          const [origBuf, prevBuf, dispBuf] = await Promise.all([
            orig.arrayBuffer(),
            prev.arrayBuffer(),
            disp.arrayBuffer(),
          ])
          const dims = async (buf: ArrayBuffer, type: string) => {
            const url = URL.createObjectURL(new Blob([buf], { type }))
            try {
              const img = new Image()
              img.src = url
              await img.decode()
              return { height: img.naturalHeight, width: img.naturalWidth }
            } finally {
              URL.revokeObjectURL(url)
            }
          }
          return {
            displayBytes: dispBuf.byteLength,
            displayDims: await dims(dispBuf, 'image/webp'),
            displayType: disp.headers.get('content-type'),
            originalBytes: origBuf.byteLength,
            previewBytes: prevBuf.byteLength,
            previewDims: await dims(prevBuf, 'image/webp'),
            previewType: prev.headers.get('content-type'),
          }
        },
        { original: `/media/items/${pngId}`, ...variants },
      )
      expect(stats.previewType).toBe('image/webp')
      expect(stats.displayType).toBe('image/webp')
      expect(stats.previewDims.width).toBeLessThanOrEqual(600)
      expect(stats.displayDims.width).toBeLessThanOrEqual(2048)
      expect(stats.previewBytes).toBeLessThan(stats.originalBytes)
      expect(stats.displayBytes).toBeLessThan(stats.originalBytes)

      const tinyPath = await publishImage(
        { app, browser, screen },
        `Pipeline Tiny ${randomUUID().slice(0, 8)}`,
        { bytes: TINY_WEBP, mime: 'image/webp' },
      )
      ownedPaths.push(tinyPath)
      const [tinyRow] = await storedMedia(app, idOf(tinyPath))
      expect(tinyRow?.preview_key).toBeNull()
      expect(tinyRow?.display_key).toBeNull()

      const gif = file('image/gif')
      const gifLabel = `Pipeline GIF ${randomUUID().slice(0, 8)}`
      const gifPath = await publishImage({ app, browser, screen }, gifLabel, {
        bytes: [...Buffer.from(gif.base64, 'base64')],
        mime: gif.contentType,
      })
      ownedPaths.push(gifPath)
      const gifId = idOf(gifPath)
      const [gifRow] = await storedMedia(app, gifId)
      expect(gifRow?.preview_key).toBeNull()
      expect(gifRow?.display_key).toBeNull()
      await app.open(gifPath)
      await expect(screen.getByRole('button', LOAD_ORIGINAL)).toHaveCount(0)

      const pngs = await browser.evaluate(() => {
        const canvas = document.createElement('canvas')
        canvas.width = 120
        canvas.height = 100
        const context = canvas.getContext('2d')
        if (!context) {
          throw new Error('Could not create canvas')
        }
        context.fillStyle = 'coral'
        context.fillRect(0, 0, 120, 100)
        context.fillStyle = 'black'
        context.fillText(crypto.randomUUID(), 2, 50)
        return [
          {
            base64: canvas.toDataURL('image/png').split(',')[1] ?? '',
            contentType: 'image/png',
          },
        ]
      })
      const token = await mcpAccessToken({ app, browser, screen })
      const saved = expect(
        toolData(
          await callTool(app, token, 'save_item', {
            description: 'MCP placeholder sample',
            media: [...pngs, file('image/gif')],
            title: `MCP placeholders ${randomUUID().slice(0, 8)}`,
            type: 'image',
          }),
        ),
      ).toMatchSchema(savedItemIdSchema)
      ownedPaths.push(`/items/${saved.item.id}`)
      const mcpRows = await storedMedia(app, saved.item.id)
      expect(mcpRows.map(row => row.position)).toEqual([0, 1])
      await assertPlaceholders(browser, [
        ...(await storedMedia(app, pngId)),
        ...(await storedMedia(app, gifId)),
        ...mcpRows,
      ])
    },
  )

  ownedInboxWriterTest(
    'renders blurred placeholders with zero layout shift, uses preview/display/original across views, and enforces inbox/delete 404s',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Cold views ${randomUUID().slice(0, 8)}`
      const path = await publishImage(
        { app, browser, screen },
        label,
        LARGE_PNG,
      )
      ownedPaths.push(path)
      const id = idOf(path)
      const variants = await bothVariantPaths(app, id)
      const selector = imageIn(path)
      const open = (url: string) => () =>
        browser.goto(url, { waitUntil: 'domcontentloaded' })

      const gallery = await observeLoad(
        browser,
        selector,
        open(`/?q=${encodeURIComponent(label)}`),
      )
      expect(
        await browser.evaluate(sel => {
          const img = [
            ...document.querySelectorAll<HTMLImageElement>(sel),
          ].find(n => n.getBoundingClientRect().width > 0)
          return img ? new URL(img.src).pathname : null
        }, selector),
      ).toBe(variants.preview)

      const detail = await observeLoad(browser, selector, open(path))
      expect(
        await browser.evaluate(() => {
          const img =
            document.querySelector<HTMLImageElement>('main article img')
          return img ? new URL(img.src).pathname : null
        }),
      ).toBe(variants.display)

      const original = await observeLoad(
        browser,
        selector,
        () => screen.getByRole('button', LOAD_ORIGINAL).tap(),
        new RegExp(`/media/items/${id}$`, 'u'),
      )
      await expect(screen.getByRole('button', LOAD_ORIGINAL)).toBeHidden()
      expect(
        await browser.evaluate(
          () =>
            document.querySelector<HTMLImageElement>('main article img')
              ?.naturalWidth ?? null,
        ),
      ).toBe(2400)

      await waitForItemInteractivity(browser)
      await screen.getByRole('button', 'Move to inbox').tap()
      await expect(
        screen.getByText('Inbox · only you can see this'),
      ).toBeVisible()

      const inbox = await observeLoad(browser, selector, open('/inbox'))
      for (const { after, during } of [gallery, detail, original, inbox]) {
        expect(during.loaded).toBe(false)
        expect(during.inlineImage).toBe(true)
        expect(during.blur).toContain('blur(')
        expect(during.clip).toBe('hidden')
        expect(after.rect).toEqual(during.rect)
        expect(after.transition).toBe('0.2s')
        expect(after.faded).toBe(true)
      }
      expect(inbox.during.rect.width).toBe(80)
      expect(inbox.during.rect.height).toBe(80)

      // Inbox variants return 404 to signed-out visitors and 404 after delete.
      const imagePaths = [
        `/media/items/${id}`,
        variants.preview,
        variants.display,
      ]
      expect(
        await Promise.all(
          imagePaths.map(url =>
            fetch(new URL(url, app.baseUrl)).then(r => r.status),
          ),
        ),
      ).toEqual([404, 404, 404])
      await deleteItemFromPage({ app, browser, screen }, path)
      ownedPaths.pop()
      expect(
        await browser.evaluate(
          async urls =>
            await Promise.all(urls.map(url => fetch(url).then(r => r.status))),
          imagePaths,
        ),
      ).toEqual([404, 404, 404])
    },
  )

  ownedTest(
    'handles early pre-hydration loads, reduced motion, missing placeholder fallback, and idempotent backfill',
    async ({ app, browser, ownedPaths, screen }) => {
      const path = await publishImage(
        { app, browser, screen },
        `Hydrate backfill ${randomUUID().slice(0, 8)}`,
        LARGE_PNG,
      )
      ownedPaths.push(path)
      const id = idOf(path)
      const selector = imageIn(path)

      // Already-loaded image before hydration shows immediately with no fade.
      const releaseEntry = await holdResponses(browser, clientEntry)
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
      } finally {
        await releaseEntry()
      }
      await waitForItemInteractivity(browser)
      expect(await imageState(browser, selector)).toMatchObject({
        hydrated: true,
        opacity: '1',
      })
      await expect(
        browser.locator(`${selector}[data-transition-observed]`),
      ).toHaveCount(0)

      // Reduced motion swaps without fading.
      await browser.emulateMedia({ reducedMotion: 'reduce' })
      const reduced = await observeLoad(browser, selector, () =>
        browser.goto(path, { waitUntil: 'domcontentloaded' }),
      )
      expect(reduced.during.inlineImage).toBe(true)
      expect(reduced.after.transitionProperty).toBe('none')
      expect(reduced.after.faded).toBe(false)
      await browser.emulateMedia({ reducedMotion: 'no-preference' })

      // Clearing variants & placeholder falls back to grey box + original, then backfill restores both idempotently.
      await executeLocalSql(
        app,
        `UPDATE item_media
         SET preview_key = NULL, display_key = NULL, variants_at = NULL,
             placeholder = NULL, placeholder_at = NULL
         WHERE item_id = '${id}';`,
      )
      const fallback = await observeLoad(browser, selector, () =>
        browser.goto(path, { waitUntil: 'domcontentloaded' }),
      )
      expect(fallback.during.blur).toBeNull()
      expect(fallback.after.rect).toEqual(fallback.during.rect)
      await expect(screen.getByRole('button', LOAD_ORIGINAL)).toHaveCount(0)

      const { failed, next, processed } = await runBackfill(browser)
      expect(next).toBeNull()
      expect(failed).not.toContain(id)
      expect(processed).toBeGreaterThanOrEqual(1)
      const settled = await bothVariantPaths(app, id)
      await assertPlaceholders(browser, await storedMedia(app, id))
      const secondRun = await runBackfillBatch(browser)
      expect(secondRun.failed).not.toContain(id)
      expect(await bothVariantPaths(app, id)).toEqual(settled)
    },
  )
})
