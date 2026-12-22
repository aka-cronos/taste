import { randomUUID } from 'node:crypto'
import type { WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { executeLocalSql } from './support/local-sql'
import {
  ownedInboxWriterTest,
  ownedTest,
  waitForItemInteractivity,
} from './support/owned'
import { publishImage } from './support/publish-image'

const LOAD_ORIGINAL_BUTTON = /Load original \(/u

/** Stops a cursor that never ends; far above any local database. */
const MAX_BACKFILL_BATCHES = 50

async function publishLargePng(
  ui: Parameters<typeof publishImage>[0],
  ownedPaths: string[],
  label: string,
) {
  const path = await publishImage(ui, label, { height: 1600, width: 2400 })
  ownedPaths.push(path)
  return { id: path.replace('/items/', ''), path }
}

// Valid 2-frame animated GIF89a (4x4, 2 colors, infinite loop).
function animatedGifBytes(): number[] {
  return [
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x04, 0x00, 0x04, 0x00, 0x80, 0x00,
    0x00, 0xe0, 0x5a, 0x2b, 0x0d, 0x94, 0x88, 0x21, 0xff, 0x0b, 0x4e, 0x45,
    0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30, 0x03, 0x01, 0x00,
    0x00, 0x00, 0x21, 0xf9, 0x04, 0x04, 0x1e, 0x00, 0x00, 0x00, 0x2c, 0x00,
    0x00, 0x00, 0x00, 0x04, 0x00, 0x04, 0x00, 0x00, 0x02, 0x05, 0x84, 0x1d,
    0x81, 0x7a, 0x50, 0x00, 0x21, 0xf9, 0x04, 0x04, 0x1e, 0x00, 0x00, 0x00,
    0x2c, 0x00, 0x00, 0x00, 0x00, 0x04, 0x00, 0x04, 0x00, 0x00, 0x02, 0x05,
    0x8c, 0x2d, 0x99, 0x87, 0x2a, 0x00, 0x3b,
  ]
}

// Minimal 1x1 lossless WebP (34 bytes); re-encoding cannot shrink it.
function tinyWebpBytes(): number[] {
  return [
    0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    0x56, 0x50, 0x38, 0x4c, 0x0d, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00,
    0x10, 0x07, 0x10, 0x11, 0x11, 0x88, 0x88, 0xfe, 0x07, 0x00,
  ]
}

async function clearVariantsInDb(app: WebApp, id: string) {
  await executeLocalSql(
    app,
    `UPDATE item_media SET preview_key = NULL, display_key = NULL, variants_at = NULL WHERE item_id = '${id}';`,
  )
}

/** The stored variants of an item, as `/media` paths; null without one. */
async function variantPaths(app: WebApp, id: string) {
  const [row] = await executeLocalSql(
    app,
    `SELECT preview_key, display_key FROM item_media WHERE item_id = '${id}';`,
  )
  const path = (key: unknown) => (key ? `/media/${key}` : null)
  return { display: path(row?.display_key), preview: path(row?.preview_key) }
}

/** Like `variantPaths`, for an item that must have both variants. */
async function bothVariantPaths(app: WebApp, id: string) {
  const { display, preview } = await variantPaths(app, id)
  if (!(display && preview)) {
    throw new Error(`Item ${id} has no variants`)
  }
  return { display, preview }
}

describe('image variants (#65)', { session: 'owner' }, () => {
  ownedTest(
    'Saving a large PNG stores preview and display WebP variants within size limits; small images that would not shrink get no variant',
    async ({ app, browser, ownedPaths, screen }) => {
      const largeLabel = `Variants-Large-${randomUUID()}`
      const { id: largeId } = await publishLargePng(
        { app, browser, screen },
        ownedPaths,
        largeLabel,
      )

      const largeStats = await browser.evaluate(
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
            displayStatus: disp.status,
            displayType: disp.headers.get('content-type'),
            originalBytes: origBuf.byteLength,
            originalStatus: orig.status,
            previewBytes: prevBuf.byteLength,
            previewDims: await dims(prevBuf, 'image/webp'),
            previewStatus: prev.status,
            previewType: prev.headers.get('content-type'),
          }
        },
        {
          original: `/media/items/${largeId}`,
          ...(await bothVariantPaths(app, largeId)),
        },
      )

      expect(largeStats.originalStatus).toBe(200)
      expect(largeStats.previewStatus).toBe(200)
      expect(largeStats.displayStatus).toBe(200)
      expect(largeStats.previewType).toBe('image/webp')
      expect(largeStats.displayType).toBe('image/webp')
      expect(largeStats.previewDims.width).toBeLessThanOrEqual(800)
      expect(largeStats.displayDims.width).toBeLessThanOrEqual(2048)
      expect(largeStats.previewBytes).toBeLessThan(largeStats.originalBytes)
      expect(largeStats.displayBytes).toBeLessThan(largeStats.originalBytes)

      const tinyLabel = `Variants-Tiny-${randomUUID()}`
      const tinyPath = await publishImage({ app, browser, screen }, tinyLabel, {
        bytes: tinyWebpBytes(),
        mime: 'image/webp',
      })
      ownedPaths.push(tinyPath)
      const tinyId = tinyPath.replace('/items/', '')

      const tinyStatus = await browser.evaluate(
        async id => await fetch(`/media/items/${id}`).then(r => r.status),
        tinyId,
      )

      expect(tinyStatus).toBe(200)
      expect(await variantPaths(app, tinyId)).toEqual({
        display: null,
        preview: null,
      })
    },
  )

  ownedInboxWriterTest(
    'Gallery cards and inbox thumbnails load preview; item detail loads display and swaps to original in place',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Variants-Views-${randomUUID()}`
      const { id, path } = await publishLargePng(
        { app, browser, screen },
        ownedPaths,
        label,
      )
      const variants = await bothVariantPaths(app, id)

      const cardSrc = await browser.evaluate(async itemLabel => {
        const link = [...document.querySelectorAll('article a')].find(
          a => a.getAttribute('aria-label') === itemLabel,
        )
        const img = link?.querySelector('img')
        if (!img) {
          throw new Error(`Card image missing for ${itemLabel}`)
        }
        img.loading = 'eager'
        await img.decode()
        return {
          naturalWidth: img.naturalWidth,
          src: new URL(img.src).pathname,
        }
      }, label)
      expect(cardSrc.src).toBe(variants.preview)
      expect(cardSrc.naturalWidth).toBeLessThanOrEqual(800)

      await screen.getByRole('link', label).tap()
      await screen.getByRole('dialog', label).waitFor()
      const loadOriginal = screen.getByRole('button', LOAD_ORIGINAL_BUTTON)
      await expect(loadOriginal).toBeVisible()

      const displaySrc = await browser.evaluate(async () => {
        const img = document.querySelector<HTMLImageElement>(
          '[role="dialog"] img',
        )
        if (!img) {
          throw new Error('Detail dialog image missing')
        }
        await img.decode()
        return {
          naturalWidth: img.naturalWidth,
          src: new URL(img.src).pathname,
        }
      })
      expect(displaySrc.src).toBe(variants.display)
      expect(displaySrc.naturalWidth).toBeLessThanOrEqual(2048)

      await loadOriginal.tap()
      await expect(loadOriginal).toBeHidden()
      const originalSrc = await browser.evaluate(async () => {
        const img = document.querySelector<HTMLImageElement>(
          '[role="dialog"] img',
        )
        if (!img) {
          throw new Error('Detail dialog image missing after swap')
        }
        await img.decode()
        return {
          naturalWidth: img.naturalWidth,
          src: new URL(img.src).pathname,
        }
      })
      expect(originalSrc.src).toBe(`/media/items/${id}`)
      expect(originalSrc.naturalWidth).toBe(2400)

      await app.open(path)
      await waitForItemInteractivity(browser)
      await screen.getByRole('button', 'Move to inbox').tap()
      await expect(
        screen.getByText('Inbox · only you can see this'),
      ).toBeVisible()

      await app.open('/inbox')
      const inboxSrc = await browser.evaluate(async itemId => {
        const link = [...document.querySelectorAll('main a')].find(a =>
          a.getAttribute('href')?.startsWith(`/items/${itemId}`),
        )
        const item = link?.closest('li')
        const img = item?.querySelector('img')
        if (!img) {
          throw new Error(`Inbox thumbnail missing for ${itemId}`)
        }
        await img.decode()
        return new URL(img.src).pathname
      }, id)
      expect(inboxSrc).toBe(variants.preview)

      await screen.getByRole('link', label).tap()
      const drawer = screen.getByRole('dialog', label)
      await drawer.waitFor()
      const inboxImage = drawer.getByRole('img', label)
      await expect(inboxImage).toHaveAttribute('src', variants.display)
      await drawer.getByRole('button', LOAD_ORIGINAL_BUTTON).tap()
      await expect(inboxImage).toHaveAttribute('src', `/media/items/${id}`)
      await expect(
        drawer.getByRole('button', LOAD_ORIGINAL_BUTTON),
      ).toBeHidden()
    },
  )

  ownedTest(
    'GIFs get no variants and stay animated everywhere',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Variants-GIF-${randomUUID()}`
      const path = await publishImage({ app, browser, screen }, label, {
        bytes: animatedGifBytes(),
        mime: 'image/gif',
      })
      ownedPaths.push(path)
      const id = path.replace('/items/', '')

      await app.open(`/?q=${label}`)
      const cardInfo = await browser.evaluate(async itemLabel => {
        const link = [...document.querySelectorAll('article a')].find(
          a => a.getAttribute('aria-label') === itemLabel,
        )
        const img = link?.querySelector('img')
        if (!img) {
          throw new Error(`GIF card image missing for ${itemLabel}`)
        }
        img.loading = 'eager'
        await img.decode()
        const res = await fetch(img.src)
        return {
          contentType: res.headers.get('content-type'),
          src: new URL(img.src).pathname,
        }
      }, label)
      expect(cardInfo.src).toBe(`/media/items/${id}`)
      expect(cardInfo.contentType).toBe('image/gif')

      await app.open(path)
      await expect(screen.getByRole('img', label)).toBeVisible()
      const detailInfo = await browser.evaluate(async itemId => {
        const img = document.querySelector<HTMLImageElement>('main article img')
        if (!img) {
          throw new Error('GIF detail image missing')
        }
        await img.decode()
        const orig = await fetch(`/media/items/${itemId}`)
        const hasLoadOriginal = [...document.querySelectorAll('button')].some(
          b => b.textContent?.trim().startsWith('Load original'),
        )
        return {
          contentType: orig.headers.get('content-type'),
          hasLoadOriginal,
          src: new URL(img.src).pathname,
        }
      }, id)
      expect(detailInfo).toEqual({
        contentType: 'image/gif',
        hasLoadOriginal: false,
        src: `/media/items/${id}`,
      })
      expect(await variantPaths(app, id)).toEqual({
        display: null,
        preview: null,
      })
    },
  )

  ownedTest(
    'Items without variants render as today with the original everywhere',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Variants-None-${randomUUID()}`
      const { id, path } = await publishLargePng(
        { app, browser, screen },
        ownedPaths,
        label,
      )
      await clearVariantsInDb(app, id)

      await app.open(`/?q=${label}`)
      const cardSrc = await browser.evaluate(async itemLabel => {
        const link = [...document.querySelectorAll('article a')].find(
          a => a.getAttribute('aria-label') === itemLabel,
        )
        const img = link?.querySelector('img')
        if (!img) {
          throw new Error(`Card image missing for ${itemLabel}`)
        }
        img.loading = 'eager'
        await img.decode()
        return new URL(img.src).pathname
      }, label)
      expect(cardSrc).toBe(`/media/items/${id}`)

      await app.open(path)
      await expect(screen.getByRole('img', label)).toBeVisible()
      const detail = await browser.evaluate(() => {
        const img = document.querySelector<HTMLImageElement>('main article img')
        if (!img) {
          throw new Error('Detail image missing')
        }
        const hasLoadOriginal = [...document.querySelectorAll('button')].some(
          b => b.textContent?.trim().startsWith('Load original'),
        )
        return {
          hasLoadOriginal,
          src: new URL(img.src).pathname,
        }
      })
      expect(detail).toEqual({
        hasLoadOriginal: false,
        src: `/media/items/${id}`,
      })
    },
  )

  ownedInboxWriterTest(
    'Inbox variants are denied to signed-out visitors and deleting an item removes its variants',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Variants-Access-${randomUUID()}`
      const { id, path } = await publishLargePng(
        { app, browser, screen },
        ownedPaths,
        label,
      )

      await app.open(path)
      await waitForItemInteractivity(browser)
      await screen.getByRole('button', 'Move to inbox').tap()
      await expect(
        screen.getByText('Inbox · only you can see this'),
      ).toBeVisible()

      const { display, preview } = await bothVariantPaths(app, id)
      const imagePaths = [`/media/items/${id}`, preview, display]
      const visitorStatuses = await Promise.all(
        imagePaths.map(url =>
          fetch(new URL(url, app.baseUrl)).then(r => r.status),
        ),
      )
      expect(visitorStatuses).toEqual([404, 404, 404])

      const ownerStatuses = await browser.evaluate(
        async urls =>
          await Promise.all(urls.map(url => fetch(url).then(r => r.status))),
        imagePaths,
      )
      expect(ownerStatuses).toEqual([200, 200, 200])

      await screen.getByRole('button', 'Delete item').tap()
      await screen.getByRole('button', 'Delete permanently').tap()
      await screen.getByRole('button', 'Add item').waitFor()
      ownedPaths.pop()

      const afterDelete = await browser.evaluate(
        async urls =>
          await Promise.all(urls.map(url => fetch(url).then(r => r.status))),
        imagePaths,
      )
      expect(afterDelete).toEqual([404, 404, 404])
    },
  )

  ownedTest(
    'Backfill endpoint generates variants for existing items, is idempotent, and rejects cross-origin or unauthenticated requests',
    async ({ app, browser, ownedPaths, screen }) => {
      const endpoint = new URL('/api/image-variants', app.baseUrl)
      const [crossOrigin, noOrigin, signedOut] = await Promise.all([
        fetch(endpoint, {
          headers: { origin: 'https://evil.example' },
          method: 'POST',
        }).then(r => r.status),
        fetch(endpoint, { method: 'POST' }).then(r => r.status),
        fetch(endpoint, {
          headers: { origin: endpoint.origin },
          method: 'POST',
        }).then(r => r.status),
      ])
      expect(crossOrigin).toBe(403)
      expect(noOrigin).toBe(403)
      expect(signedOut).toBe(401)

      const label = `Variants-Backfill-${randomUUID()}`
      const { id, path } = await publishLargePng(
        { app, browser, screen },
        ownedPaths,
        label,
      )
      await clearVariantsInDb(app, id)

      await app.open(path)
      const runBackfill = async (after: string) => {
        const text = await browser.evaluate(
          async cursor =>
            await fetch(
              `/api/image-variants?after=${encodeURIComponent(cursor)}`,
              { method: 'POST' },
            ).then(r => r.text()),
          after,
        )
        const parsed: {
          failed: string[]
          next: string | null
          processed: number
        } = JSON.parse(text)
        return parsed
      }

      // The local database may hold other unsettled images, and each request
      // settles one batch, so follow `next` until every image was tried.
      const failed: string[] = []
      let processed = 0
      let next: string | null = ''
      for (
        let batch = 0;
        next !== null && batch < MAX_BACKFILL_BATCHES;
        batch += 1
      ) {
        // biome-ignore lint/performance/noAwaitInLoops: each batch starts from the cursor the previous one returned
        const { next: following, ...run } = await runBackfill(next)
        failed.push(...run.failed)
        processed += run.processed
        next = following
      }
      expect(next).toBeNull()
      expect(failed).toEqual([])
      expect(processed).toBeGreaterThanOrEqual(1)

      // Settled images are never picked up again. A flow in another file may be
      // between saving an image and settling it, so poll until none is.
      const settled = await bothVariantPaths(app, id)
      await expect
        .poll(() => runBackfill(''))
        .toEqual({ failed: [], next: null, processed: 0 })
      expect(await bothVariantPaths(app, id)).toEqual(settled)

      await app.open(path)
      await expect(
        screen.getByRole('button', LOAD_ORIGINAL_BUTTON),
      ).toBeVisible()
      const srcAfter = await browser.evaluate(() => {
        const img = document.querySelector<HTMLImageElement>('main article img')
        if (!img) {
          throw new Error('Detail image missing after backfill')
        }
        return new URL(img.src).pathname
      })
      expect(srcAfter).toBe((await bothVariantPaths(app, id)).display)
    },
  )
})
