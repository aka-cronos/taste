import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { Browser } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import type { Screen } from 'e2e'
import { expect } from 'e2e'
import { ownedTest, waitForItemInteractivity } from './support/owned'

const LOAD_ORIGINAL_BUTTON = /Load original \(/u

/** Stops a cursor that never ends; far above any local database. */
const MAX_BACKFILL_BATCHES = 50

async function dropFile(
  app: { open: (path?: string) => Promise<void> },
  browser: Browser,
  screen: Screen,
  options: {
    bytes?: number[]
    height?: number
    label: string
    mime: string
    name: string
    width?: number
  },
) {
  await app.open('/?add=true')
  await screen.getByRole('dialog', 'Add item').waitFor()
  await screen
    .getByRole('group', 'Item type')
    .getByRole('button', 'Image')
    .tap()

  await browser.evaluate(async opts => {
    let blob: Blob
    if (opts.bytes) {
      blob = new Blob([new Uint8Array(opts.bytes)], { type: opts.mime })
    } else {
      const width = opts.width ?? 2400
      const height = opts.height ?? 1600
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        throw new Error('Could not get 2D canvas context')
      }
      const grad = ctx.createLinearGradient(0, 0, width, height)
      grad.addColorStop(0, '#c2410c')
      grad.addColorStop(0.5, '#0f766e')
      grad.addColorStop(1, '#1d4ed8')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, width, height)
      for (let i = 0; i < 40; i += 1) {
        ctx.fillStyle =
          i % 2 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.18)'
        ctx.fillRect(i * 55, (i * 37) % Math.max(1, height - 180), 160, 160)
      }
      ctx.fillStyle = '#ffffff'
      ctx.font = 'bold 72px sans-serif'
      ctx.fillText(opts.label, 80, Math.floor(height / 2), width - 160)
      blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          value =>
            value ? resolve(value) : reject(new Error('toBlob returned null')),
          opts.mime,
        )
      })
    }
    const file = new File([blob], opts.name, { type: opts.mime })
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
    return blob.size
  }, options)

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
  return path
}

async function publishLargePng(
  app: { open: (path?: string) => Promise<void> },
  browser: Browser,
  screen: Screen,
  ownedPaths: string[],
  label: string,
) {
  const path = await dropFile(app, browser, screen, {
    height: 1600,
    label,
    mime: 'image/png',
    name: `${label}.png`,
    width: 2400,
  })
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

function clearVariantsInDb(id: string) {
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
      `UPDATE items SET preview_key = NULL, display_key = NULL, variants_at = NULL WHERE id = '${id}';`,
    ],
    { stdio: 'pipe' },
  )
}

describe('image variants (#65)', { session: 'owner' }, () => {
  ownedTest(
    'Saving a large PNG stores preview and display WebP variants within size limits; small images that would not shrink get no variant',
    async ({ app, browser, ownedPaths, screen }) => {
      const largeLabel = `Variants-Large-${randomUUID()}`
      const { id: largeId } = await publishLargePng(
        app,
        browser,
        screen,
        ownedPaths,
        largeLabel,
      )

      const largeStats = await browser.evaluate(async id => {
        const [orig, prev, disp] = await Promise.all([
          fetch(`/media/items/${id}`),
          fetch(`/media/items/${id}/preview`),
          fetch(`/media/items/${id}/display`),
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
      }, largeId)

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
      const tinyPath = await dropFile(app, browser, screen, {
        bytes: tinyWebpBytes(),
        label: tinyLabel,
        mime: 'image/webp',
        name: `${tinyLabel}.webp`,
      })
      ownedPaths.push(tinyPath)
      const tinyId = tinyPath.replace('/items/', '')

      const tinyStats = await browser.evaluate(async id => {
        const [orig, prev, disp] = await Promise.all([
          fetch(`/media/items/${id}`).then(r => r.status),
          fetch(`/media/items/${id}/preview`).then(r => r.status),
          fetch(`/media/items/${id}/display`).then(r => r.status),
        ])
        return { disp, orig, prev }
      }, tinyId)

      expect(tinyStats).toEqual({ disp: 404, orig: 200, prev: 404 })
    },
  )

  ownedTest(
    'Gallery cards and inbox thumbnails load preview; item detail loads display and swaps to original in place',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Variants-Views-${randomUUID()}`
      const { id, path } = await publishLargePng(
        app,
        browser,
        screen,
        ownedPaths,
        label,
      )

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
      expect(cardSrc.src).toBe(`/media/items/${id}/preview`)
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
      expect(displaySrc.src).toBe(`/media/items/${id}/display`)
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
      expect(inboxSrc).toBe(`/media/items/${id}/preview`)
    },
  )

  ownedTest(
    'GIFs get no variants and stay animated everywhere',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Variants-GIF-${randomUUID()}`
      const path = await dropFile(app, browser, screen, {
        bytes: animatedGifBytes(),
        label,
        mime: 'image/gif',
        name: `${label}.gif`,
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
        const [orig, prev, disp] = await Promise.all([
          fetch(`/media/items/${itemId}`),
          fetch(`/media/items/${itemId}/preview`),
          fetch(`/media/items/${itemId}/display`),
        ])
        const hasLoadOriginal = [...document.querySelectorAll('button')].some(
          b => b.textContent?.trim().startsWith('Load original'),
        )
        return {
          contentType: orig.headers.get('content-type'),
          displayStatus: disp.status,
          hasLoadOriginal,
          previewStatus: prev.status,
          src: new URL(img.src).pathname,
        }
      }, id)
      expect(detailInfo).toEqual({
        contentType: 'image/gif',
        displayStatus: 404,
        hasLoadOriginal: false,
        previewStatus: 404,
        src: `/media/items/${id}`,
      })
    },
  )

  ownedTest(
    'Items without variants render as today with the original everywhere',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Variants-None-${randomUUID()}`
      const { id, path } = await publishLargePng(
        app,
        browser,
        screen,
        ownedPaths,
        label,
      )
      clearVariantsInDb(id)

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

  ownedTest(
    'Inbox variants are denied to signed-out visitors and deleting an item removes its variants',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Variants-Access-${randomUUID()}`
      const { id, path } = await publishLargePng(
        app,
        browser,
        screen,
        ownedPaths,
        label,
      )

      await app.open(path)
      await waitForItemInteractivity(browser)
      await screen.getByRole('button', 'Move to inbox').tap()
      await expect(
        screen.getByText('Inbox · only you can see this'),
      ).toBeVisible()

      const visitorStatuses = await Promise.all([
        fetch(new URL(`/media/items/${id}`, app.baseUrl)).then(r => r.status),
        fetch(new URL(`/media/items/${id}/preview`, app.baseUrl)).then(
          r => r.status,
        ),
        fetch(new URL(`/media/items/${id}/display`, app.baseUrl)).then(
          r => r.status,
        ),
      ])
      expect(visitorStatuses).toEqual([404, 404, 404])

      const ownerStatuses = await browser.evaluate(
        async itemId =>
          await Promise.all([
            fetch(`/media/items/${itemId}`).then(r => r.status),
            fetch(`/media/items/${itemId}/preview`).then(r => r.status),
            fetch(`/media/items/${itemId}/display`).then(r => r.status),
          ]),
        id,
      )
      expect(ownerStatuses).toEqual([200, 200, 200])

      await screen.getByRole('button', 'Delete item').tap()
      await screen.getByRole('button', 'Delete permanently').tap()
      await screen.getByRole('button', 'Add item').waitFor()
      ownedPaths.pop()

      const afterDelete = await browser.evaluate(
        async itemId =>
          await Promise.all([
            fetch(`/media/items/${itemId}`).then(r => r.status),
            fetch(`/media/items/${itemId}/preview`).then(r => r.status),
            fetch(`/media/items/${itemId}/display`).then(r => r.status),
          ]),
        id,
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
        app,
        browser,
        screen,
        ownedPaths,
        label,
      )
      clearVariantsInDb(id)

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

      expect(await runBackfill('')).toEqual({
        failed: [],
        next: null,
        processed: 0,
      })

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
      expect(srcAfter).toBe(`/media/items/${id}/display`)
    },
  )
})
