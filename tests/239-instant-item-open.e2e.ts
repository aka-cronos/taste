import { randomUUID } from 'node:crypto'
import type { Browser, WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'
import { holdResponse, waitForHydration } from './support/hydration'
import { executeLocalSql } from './support/local-sql'
import { ownedInboxWriterTest, ownedTest } from './support/owned'
import { seedItems } from './support/seed-items'

const title = 'Evening field study'
const description = 'A synthetic study in green and blue.'
const rpc = '**/_serverFn/**'
const serverFunctionSchema = z.object({ export: z.string() })

function serverFunction(url: string) {
  const id = new URL(url).pathname.split('/').at(-1) ?? ''
  const { export: name } = serverFunctionSchema.parse(
    JSON.parse(Buffer.from(id, 'base64url').toString()),
  )
  return name.split('_createServerFn_')[0]
}

async function holdItem(browser: Browser, name: string) {
  const requested = holdResponse()
  const response = holdResponse()
  await browser.route(rpc, async route => {
    if (serverFunction(route.request.url) === name) {
      requested.release()
      await response.pending
    }
    await route.continue()
  })
  return { requested: requested.pending, release: response.release }
}

function svg(width: number, color: string) {
  return {
    body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width / 2}"><rect width="100%" height="100%" fill="${color}"/></svg>`,
    contentType: 'image/svg+xml',
  }
}

const transparentDisplay = {
  body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><rect width="600" height="600" fill="#1d4ed8" fill-opacity="0.5"/></svg>',
  contentType: 'image/svg+xml',
}

async function imageFixture(
  app: WebApp,
  browser: Browser,
  ownedPaths: string[],
  sized = true,
) {
  const id = `field-${randomUUID()}`
  const path = `/items/${id}`
  const key = `items/${id}`
  const preview = `/media/${key}-preview`
  const display = `/media/${key}-display`
  await seedItems(app, [
    {
      id,
      title,
      description,
      type: 'image',
      image: { key, width: 1200, height: 600 },
    },
  ])
  ownedPaths.push(path)
  await executeLocalSql(
    app,
    `UPDATE item_media SET preview_key='${key}-preview', display_key='${key}-display',
     placeholder='${`data:image/svg+xml,${encodeURIComponent(svg(20, 'orange').body)}`}'
     ${sized ? '' : ', width=NULL, height=NULL'} WHERE item_id='${id}';`,
  )
  await browser.route(`**${preview}`, route =>
    route.fulfill(svg(600, '#0f766e')),
  )
  return { display, id, path, preview }
}

async function openCard(
  app: WebApp,
  browser: Browser,
  path: string,
  host = '/',
) {
  await app.open(host)
  await waitForHydration(browser, `a[href="${path}"]`)
}

function imageState(browser: Browser, container: string, source: string) {
  return browser.evaluate(
    ({ scope, src }) => {
      const img = document.querySelector<HTMLImageElement>(
        `${scope} img[src="${src}"]`,
      )
      if (!img) {
        return null
      }
      const panel = img.closest('[role="dialog"]')?.getBoundingClientRect()
      const box = img.parentElement?.getBoundingClientRect()
      return {
        complete: img.complete,
        pixels: img.naturalWidth,
        opacity: getComputedStyle(img).opacity,
        box:
          panel && box
            ? {
                width: Math.round(box.width),
                height: Math.round(box.height),
                x: Math.round(box.x - panel.x),
                y: Math.round(box.y - panel.y),
              }
            : null,
      }
    },
    { scope: container, src: source },
  )
}

const galleryCard = 'main article'
const drawerContent = '[role="dialog"]'

describe('Instant item open', { session: 'owner' }, () => {
  ownedTest(
    'With the item request held back, tapping a card shows its title, text and preview immediately, without "Loading…" or the blurred placeholder.',
    async ({ app, browser, screen, ownedPaths }) => {
      const { display, path, preview } = await imageFixture(
        app,
        browser,
        ownedPaths,
      )
      await browser.clearCookies()
      const media = holdResponse()
      await browser.route(`**${display}`, async route => {
        await media.pending
        await route.fulfill(svg(1200, '#1d4ed8'))
      })
      await openCard(app, browser, path)
      await expect
        .poll(
          async () => (await imageState(browser, galleryCard, preview))?.pixels,
        )
        .toBe(600)
      const held = await holdItem(browser, 'getGalleryItem')
      const drawer = screen.getByRole('dialog', title)
      try {
        await browser.locator(`a[href="${path}"]`).tap()
        await expect(drawer.getByText(description)).toBeVisible()
        await held.requested
        await expect(drawer.getByText('Loading…')).toHaveCount(0)
        await expect
          .poll(
            async () =>
              (await imageState(browser, drawerContent, preview))?.opacity,
          )
          .toBe('1')
        await expect(
          browser.locator(`${drawerContent} [data-placeholder]`),
        ).toHaveCount(0)
        await app.screenshot('239-1')
      } finally {
        held.release()
        media.release()
      }
    },
  )

  ownedTest(
    'The display version replaces the preview when it is ready, without a layout shift. If it fails to load, the preview stays.',
    async ({ app, browser, screen, ownedPaths }) => {
      await browser.setViewport({ width: 1280, height: 900 })
      for (const sized of [true, false]) {
        const evidencePrefix = sized ? '239-2-sized' : '239-2-unsized'
        // biome-ignore lint/performance/noAwaitInLoops: both cases use the same browser
        await browser.emulateMedia({
          reducedMotion: sized ? 'no-preference' : 'reduce',
        })
        const { display, path, preview } = await imageFixture(
          app,
          browser,
          ownedPaths,
          sized,
        )
        const media = holdResponse()
        const requested = holdResponse()
        await browser.route(`**${display}`, async route => {
          requested.release()
          await media.pending
          await route.abort()
        })
        try {
          await openCard(app, browser, path)
          const card = browser.locator(`a[href="${path}"]`)
          await expect
            .poll(
              async () =>
                (await imageState(browser, galleryCard, preview))?.pixels,
            )
            .toBe(600)
          await card.tap()
          await expect(screen.getByRole('dialog', title)).toBeVisible()
          await requested.pending
          await expect
            .poll(
              async () =>
                (await imageState(browser, drawerContent, preview))?.opacity,
            )
            .toBe('1')
          media.release()
          await expect
            .poll(async () => {
              const image = await imageState(browser, drawerContent, display)
              return (
                image && {
                  complete: image.complete,
                  opacity: image.opacity,
                  pixels: image.pixels,
                }
              )
            })
            .toEqual({ complete: true, opacity: '0', pixels: 0 })
          await expect
            .poll(
              async () =>
                (await imageState(browser, drawerContent, preview))?.opacity,
            )
            .toBe('1')
          await app.screenshot(`${evidencePrefix}-failed-display`)
          await browser.unroute(`**${display}`)
          const replacement = holdResponse()
          await browser.route(`**${display}`, async route => {
            await replacement.pending
            await route.fulfill(transparentDisplay)
          })
          try {
            await openCard(app, browser, path)
            await card.tap()
            await expect
              .poll(
                async () =>
                  (await imageState(browser, drawerContent, preview))?.opacity,
              )
              .toBe('1')
            await expect(screen.getByRole('button', 'Edit item')).toBeVisible()
            const before = (await imageState(browser, drawerContent, preview))
              ?.box
            expect(before).toBeTruthy()
            await app.screenshot(`${evidencePrefix}-held-display`)
            replacement.release()
            await expect
              .poll(
                async () =>
                  (await imageState(browser, drawerContent, display))?.pixels,
              )
              .toBe(1200)
            await expect
              .poll(
                async () =>
                  (await imageState(browser, drawerContent, display))?.opacity,
              )
              .toBe('1')
            await expect
              .poll(
                async () =>
                  (await imageState(browser, drawerContent, preview))?.opacity,
              )
              .toBe('0')
            const after = (await imageState(browser, drawerContent, display))
              ?.box
            expect(after).toEqual(before)
            await app.screenshot(`${evidencePrefix}-transparent-display`)
          } finally {
            replacement.release()
          }
        } finally {
          media.release()
          await browser.unroute(`**${display}`)
        }
      }
    },
  )

  ownedTest(
    'Opening and closing an item sends no request for the gallery list or its tags, even when both are more than 30 seconds old. Changing a filter still does.',
    async ({ app, browser, screen, ownedPaths }) => {
      const id = `note-${randomUUID()}`
      const path = `/items/${id}`
      await seedItems(app, [{ id, title, note: description }])
      ownedPaths.push(path)
      await browser.clearCookies()
      await openCard(app, browser, path)
      const requests: string[] = []
      await browser.route(rpc, async route => {
        const name = serverFunction(route.request.url)
        if (name === 'listGallery' || name === 'listGalleryTags') {
          requests.push(name)
        }
        await route.continue()
      })
      await browser.clock.setFixedTime(
        await browser.evaluate(() => Date.now() + 31_000),
      )
      await browser.locator(`a[href="${path}"]`).tap()
      const drawer = screen.getByRole('dialog', title)
      await drawer.getByRole('button', 'Close', { exact: true }).tap()
      await expect(drawer).toBeHidden()
      expect(requests).toEqual([])
      const search = screen.getByRole('searchbox', 'Search')
      await search.fill(title)
      await search.press('Enter')
      await expect
        .poll(() => [...new Set(requests)].sort())
        .toEqual(['listGallery', 'listGalleryTags'])
      await expect(browser.locator(`a[href="${path}"]`)).toBeVisible()
      await app.screenshot('239-3')
    },
  )

  ownedTest(
    "The owner's collections and editor appear only once the full item has loaded, never from the card's data.",
    async ({ app, browser, screen, ownedPaths }) => {
      const id = `owner-${randomUUID()}`
      const path = `/items/${id}`
      await seedItems(app, [{ id, title, note: description }])
      ownedPaths.push(path)
      const collection = `collection-${randomUUID()}`
      await executeLocalSql(
        app,
        `INSERT INTO collections (id, name, created_at) VALUES ('${collection}', 'Field studies', ${Date.now()});`,
      )
      try {
        await openCard(app, browser, path)
        const held = await holdItem(browser, 'getOwnerItem')
        const drawer = screen.getByRole('dialog', title)
        const edit = drawer.getByRole('button', 'Edit item')
        const collections = drawer.getByRole('combobox', 'Collections')
        try {
          await browser.locator(`a[href="${path}"]`).tap()
          await expect(drawer.getByText(description)).toBeVisible()
          await held.requested
          await expect(edit).toHaveCount(0)
          await expect(collections).toHaveCount(0)
          await app.screenshot('239-4-held')
        } finally {
          held.release()
        }
        await expect(edit).toBeVisible()
        await expect(collections).toBeVisible()
        await app.screenshot('239-4')
      } finally {
        await executeLocalSql(
          app,
          `DELETE FROM collections WHERE id='${collection}';`,
        )
      }
    },
  )

  ownedInboxWriterTest(
    'An item hidden or deleted since the list loaded ends in "This item is no longer available."',
    async ({ app, browser, screen, ownedPaths }) => {
      for (const action of ['hide', 'delete']) {
        const id = `gone-${randomUUID()}`
        const path = `/items/${id}`
        // biome-ignore lint/performance/noAwaitInLoops: each state starts with its own open gallery
        await seedItems(app, [{ id, title, note: description }])
        ownedPaths.push(path)
        await browser.clearCookies()
        await openCard(app, browser, path)
        await executeLocalSql(
          app,
          action === 'hide'
            ? `UPDATE items SET status='inbox', published_at=NULL WHERE id='${id}';`
            : `DELETE FROM items WHERE id='${id}';`,
        )
        await browser.locator(`a[href="${path}"]`).tap()
        const drawer = screen.getByRole('dialog')
        await expect(
          drawer.getByText('This item is no longer available.'),
        ).toBeVisible()
        await expect(drawer.getByText(description)).toHaveCount(0)
        await app.screenshot(`239-5-${action}`)
      }
    },
  )

  ownedInboxWriterTest(
    'Saving, publishing or deleting from the drawer still updates the list behind it.',
    async ({ app, browser, screen, ownedPaths }) => {
      const id = `write-${randomUUID()}`
      const path = `/items/${id}`
      const revised = 'Revised evening field study'
      await seedItems(app, [{ id, title, note: description, status: 'inbox' }])
      ownedPaths.push(path)
      await openCard(app, browser, path, '/inbox')
      await browser.locator(`a[href="${path}"]`).tap()
      const drawer = screen.getByRole('dialog')
      await drawer.getByRole('button', 'Edit item').tap()
      await drawer.getByRole('textbox', 'Title').fill(revised)
      await drawer.getByRole('button', 'Save changes').tap()
      await expect(
        drawer.getByRole('heading', revised, { exact: true }),
      ).toBeVisible()
      await drawer.getByRole('button', 'Close', { exact: true }).tap()
      await expect(
        screen.getByRole('link', revised, { exact: true }),
      ).toBeVisible()
      expect(
        await executeLocalSql(app, `SELECT title FROM items WHERE id='${id}';`),
      ).toEqual([{ title: revised }])
      await app.screenshot('239-6-saved')
      await screen.getByRole('link', revised, { exact: true }).tap()
      await drawer.getByRole('button', 'Publish item').tap()
      // The list refreshes after the drawer has left the item, for the next
      // row or, from the last one, for the bare inbox.
      await expect(browser.locator(`a[href="${path}"]`)).toHaveCount(0)
      await expect(
        drawer.getByRole('heading', revised, { exact: true }),
      ).toHaveCount(0)
      if (new URL(await browser.url()).pathname !== '/inbox') {
        await drawer.getByRole('button', 'Close', { exact: true }).tap()
      }
      await expect(browser).toHaveURL('/inbox')
      await expect(drawer).toBeHidden()
      await expect(
        screen.getByRole('link', revised, { exact: true }),
      ).toHaveCount(0)
      expect(
        await executeLocalSql(
          app,
          `SELECT status FROM items WHERE id='${id}';`,
        ),
      ).toEqual([{ status: 'published' }])
      await app.screenshot('239-6-published')
      await openCard(app, browser, path)
      await screen.getByRole('link', revised, { exact: true }).tap()
      await drawer.getByRole('button', 'Delete item').tap()
      const confirmation = screen.getByRole('alertdialog')
      await confirmation.getByRole('button', 'Delete permanently').tap()
      await expect(confirmation).toBeHidden()
      await expect(drawer).toBeHidden()
      await expect(
        screen.getByRole('link', revised, { exact: true }),
      ).toHaveCount(0)
      expect(
        await executeLocalSql(app, `SELECT id FROM items WHERE id='${id}';`),
      ).toEqual([])
      await app.screenshot('239-6-deleted')
    },
  )

  ownedTest(
    "The same holds from a collection. Loading an item's own page works as before.",
    async ({ app, browser, screen, ownedPaths }) => {
      const { display, id, path, preview } = await imageFixture(
        app,
        browser,
        ownedPaths,
      )
      const collection = `collection-${randomUUID()}`
      const host = `/collections/${collection}`
      await executeLocalSql(
        app,
        `INSERT INTO collections (id, name, created_at) VALUES ('${collection}', 'Field studies', ${Date.now()});
       INSERT INTO collection_items (collection_id, item_id, added_at) VALUES ('${collection}', '${id}', ${Date.now()});`,
      )
      try {
        const media = holdResponse()
        await browser.route(`**${display}`, async route => {
          await media.pending
          await route.fulfill(svg(1200, '#1d4ed8'))
        })
        const requests: string[] = []
        await openCard(app, browser, path, host)
        await expect
          .poll(
            async () =>
              (await imageState(browser, galleryCard, preview))?.pixels,
          )
          .toBe(600)
        await browser.clock.setFixedTime(
          await browser.evaluate(() => Date.now() + 31_000),
        )
        const held = await holdItem(browser, 'getOwnerItem')
        await browser.route(rpc, async route => {
          const name = serverFunction(route.request.url)
          if (name === 'getCollection' || name === 'listCollectionItems') {
            requests.push(name)
          }
          await route.fallback()
        })
        const drawer = screen.getByRole('dialog', title)
        try {
          await browser.locator(`a[href="${path}"]`).tap()
          await expect(drawer.getByText(description)).toBeVisible()
          await held.requested
          await expect
            .poll(
              async () =>
                (await imageState(browser, drawerContent, preview))?.opacity,
            )
            .toBe('1')
          await expect(drawer.getByRole('button', 'Edit item')).toHaveCount(0)
          await app.screenshot('239-7-collection')
        } finally {
          held.release()
          media.release()
        }
        await expect(drawer.getByRole('button', 'Edit item')).toBeVisible()
        await expect
          .poll(
            async () =>
              (await imageState(browser, drawerContent, display))?.pixels,
          )
          .toBe(1200)
        await drawer.getByRole('button', 'Close', { exact: true }).tap()
        await expect(drawer).toBeHidden()
        expect(requests).toEqual([])
        await app.open(path)
        await expect(
          screen.getByRole('heading', title, { exact: true }),
        ).toBeVisible()
        await expect(screen.getByText(description)).toBeVisible()
        await expect
          .poll(
            async () => (await imageState(browser, 'article', display))?.pixels,
          )
          .toBe(1200)
        await expect(
          browser.locator(`article img[src="${preview}"]`),
        ).toHaveCount(0)
        await app.screenshot('239-7-item-page')
      } finally {
        await executeLocalSql(
          app,
          `DELETE FROM collections WHERE id='${collection}';`,
        )
      }
    },
  )
})
