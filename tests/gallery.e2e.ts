import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Browser, WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import { test } from './support/inbox'
import { executeLocalSql } from './support/local-sql'
import { ownedTest } from './support/owned'
import { publishImage } from './support/publish-image'
import { publishNote } from './support/publish-note'
import { seedItems } from './support/seed-items'

const TAG_COMBOBOX = 'Tags (match all selected)'

const publishNotes = (app: WebApp, prefix: string, notes: string[]) =>
  seedItems(
    app,
    notes.map((note, index) => {
      const at = index + 1
      const id = `${prefix}-${String(at).padStart(2, '0')}`
      return { at, id, note, title: id }
    }),
  )

const tagFirstNote = (app: WebApp, prefix: string) =>
  executeLocalSql(
    app,
    `INSERT INTO tags (name, normalized_name) VALUES ('${prefix}', '${prefix}');
    INSERT INTO item_tags (item_id, tag_id) SELECT '${prefix}-01', id FROM tags WHERE normalized_name = '${prefix}';`,
  )

const removeNotes = (app: WebApp, prefix: string) =>
  executeLocalSql(
    app,
    `DELETE FROM items WHERE id GLOB '${prefix}*';
    DELETE FROM tags WHERE normalized_name GLOB '${prefix}*';`,
  )

const galleryTest = test.extend<{
  gallery: (count: number, mixed?: boolean) => Promise<string>
  unrelatedItem: { publish: () => Promise<void>; remove: () => Promise<void> }
}>({
  gallery: async ({ app }, use) => {
    const prefix = `masonry${randomUUID().replaceAll('-', '')}`
    let batch = 0
    try {
      await use(async (count, mixed = false) => {
        batch += 1
        const subPrefix = `${prefix}b${batch}`
        const notes = Array.from({ length: count }, (_, index) =>
          mixed
            ? 'A note about a design reference. '.repeat(index + 1)
            : 'A short design reference.',
        )
        await publishNotes(app, subPrefix, notes)
        await tagFirstNote(app, subPrefix)
        return subPrefix
      })
    } finally {
      await removeNotes(app, prefix)
    }
  },
  unrelatedItem: async ({ app }, use) => {
    const prefix = `unrelated${randomUUID().replaceAll('-', '')}`
    const remove = async () => {
      await removeNotes(app, prefix)
    }
    try {
      await use({
        publish: async () => {
          await publishNotes(app, prefix, ['Another flow published this.'])
          await tagFirstNote(app, prefix)
        },
        remove,
      })
    } finally {
      await remove()
    }
  },
})

function cardBoxes(browser: Browser) {
  return browser.evaluate(async () => {
    await document.fonts.ready
    return [...document.querySelectorAll('article')]
      .filter(card => card.getClientRects().length > 0)
      .map(card => {
        const { x, y, width, height } = card.getBoundingClientRect()
        return {
          height,
          name: card.querySelector('a')?.getAttribute('aria-label') ?? '',
          width,
          x,
          y: y + scrollY,
        }
      })
  })
}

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
      naturalHeight: img.naturalHeight,
      naturalWidth: img.naturalWidth,
      objectFit: style.objectFit,
      objectPosition: style.objectPosition,
      storedHeight: img.getAttribute('height'),
      storedWidth: img.getAttribute('width'),
      width: rect.width,
    }
  }, label)
}

/** The left edge and height-to-width ratio of every visible card image. */
function galleryImages(browser: Browser) {
  return browser.evaluate(async () => {
    const images = [
      ...document.querySelectorAll<HTMLImageElement>('article img'),
    ].filter(img => img.getClientRects().length > 0)
    await Promise.all(
      images.map(async img => {
        img.loading = 'eager'
        await img.decode()
      }),
    )
    return images.map(img => {
      const { height, width, x } = img.getBoundingClientRect()
      return { ratio: height / width, x: Math.round(x) }
    })
  })
}

/**
 * Seeds landscape image cards. The browser gets their files from a route, so
 * nothing is uploaded: only their place in the gallery matters.
 */
async function seedLandscapes(
  { app, browser }: { app: WebApp; browser: Browser },
  prefix: string,
  count: number,
) {
  const size = { height: 400, width: 800 }
  const items = Array.from({ length: count }, (_, index) => {
    const id = `${prefix}-${index}`
    return {
      at: index + 1,
      description: id,
      id,
      image: { ...size, key: `items/${id}` },
      type: 'image' as const,
    }
  })
  await browser.route(`**/media/items/${prefix}-*`, route =>
    route.fulfill({
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}"><rect width="100%" height="100%" fill="#0f766e"/></svg>`,
      contentType: 'image/svg+xml',
    }),
  )
  await seedItems(app, items)
  return items.map(({ id }) => `/items/${id}`)
}

const viewports = [
  { columns: 2, width: 390 },
  { columns: 3, width: 700 },
  { columns: 4, width: 1100 },
  { columns: 5, width: 1400 },
]

describe('Gallery filters, masonry, tall images, and drawer', {
  session: 'owner',
}, () => {
  galleryTest(
    'keeps filters in one desktop row with 200 tags, wraps cleanly on mobile, and applies search + match-all tag filters on reload',
    async ({ app, browser, screen }) => {
      const prefix = `flt${randomUUID().replaceAll('-', '').slice(0, 8)}`
      const tagValues = Array.from({ length: 200 }, (_, i) => {
        const name = `${prefix}-${String(i).padStart(3, '0')}`
        return `('${name}', '${name}')`
      })
      const ink = `${prefix}-000`
      const paper = `${prefix}-001`
      try {
        await seedItems(app, [
          {
            at: 1,
            id: `${prefix}-a`,
            note: 'One tag',
            title: `${prefix} ink only`,
          },
          {
            at: 2,
            id: `${prefix}-b`,
            note: 'Two tags',
            title: `${prefix} both tags`,
          },
        ])
        await executeLocalSql(
          app,
          `INSERT INTO tags (name, normalized_name) VALUES ${tagValues.join(', ')};
           INSERT INTO item_tags (item_id, tag_id)
           SELECT '${prefix}-a', id FROM tags WHERE normalized_name = '${ink}';
           INSERT INTO item_tags (item_id, tag_id)
           SELECT '${prefix}-b', id FROM tags WHERE normalized_name GLOB '${prefix}-*';`,
        )

        await browser.setViewport({ height: 900, width: 1280 })
        await app.open('/')
        await waitForHydration(browser, '#gallery-tags')
        const tags = screen.getByRole('combobox', TAG_COMBOBOX)
        const search = screen.getByRole('searchbox', 'Search')
        const type = screen.getByRole('combobox', 'Type')
        await tags.fill(prefix)
        await expect(
          screen.getByRole('listbox', TAG_COMBOBOX).getByRole('option'),
        ).toHaveCount(200)
        await tags.press('Escape')

        const searchBox = await search.boundingBox()
        const tagsBox = await tags.boundingBox()
        const typeBox = await type.boundingBox()
        assert(searchBox && tagsBox && typeBox, 'Expected visible filters')
        expect(searchBox.x).toBeLessThan(tagsBox.x)
        expect(tagsBox.x).toBeLessThan(typeBox.x)
        expect(
          Math.abs(
            searchBox.y + searchBox.height / 2 - tagsBox.y - tagsBox.height / 2,
          ),
        ).toBeLessThan(5)
        expect(
          Math.abs(searchBox.y + searchBox.height - typeBox.y - typeBox.height),
        ).toBeLessThan(5)

        await tags.fill(ink)
        await expect(tags).toHaveAccessibleName(TAG_COMBOBOX)
        await expect(
          screen.getByRole('listbox', TAG_COMBOBOX).getByRole('option'),
        ).toHaveCount(1)
        await tags.press('ArrowDown')
        await tags.press('Enter')
        await expect(
          screen.getByRole('link', `${prefix} ink only`),
        ).toBeVisible()
        await tags.fill(paper)
        await screen.getByRole('option', paper).tap()
        const expectedTags = JSON.stringify([ink, paper])
        await expect
          .poll(async () =>
            new URL(await browser.url()).searchParams.get('tags'),
          )
          .toBe(expectedTags)
        await browser.reload()
        await waitForHydration(browser, `[aria-label="Remove ${paper}"]`)
        await expect(
          screen.getByRole('link', `${prefix} both tags`),
        ).toBeVisible()
        await expect(
          screen.getByRole('link', `${prefix} ink only`),
        ).toHaveCount(0)
        await expect(screen.getByRole('button', `Remove ${ink}`)).toBeVisible()
        await screen.getByRole('button', `Remove ${paper}`).tap()
        await expect(screen.getByRole('button', `Remove ${paper}`)).toHaveCount(
          0,
        )

        await browser.setViewport({ height: 844, width: 390 })
        const mSearch = await search.boundingBox()
        const mTags = await tags.boundingBox()
        const mType = await type.boundingBox()
        assert(mSearch && mTags && mType, 'Expected mobile filters')
        expect(mSearch.y + mSearch.height).toBeLessThan(mTags.y)
        expect(mTags.y + mTags.height).toBeLessThan(mType.y)
        await expect
          .poll(() =>
            browser.evaluate(
              () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
          )
          .toBe(true)

        await app.open('/')
        await waitForHydration(browser, 'input[type="search"]')
        await search.fill(`${prefix} both tags`)
        await search.press('Enter')
        await expect
          .poll(async () => new URL(await browser.url()).searchParams.get('q'))
          .toBe(`${prefix} both tags`)
        await expect(
          screen.getByRole('link', `${prefix} both tags`),
        ).toBeVisible()
        await expect(
          screen.getByRole('link', `${prefix} ink only`),
        ).toHaveCount(0)
      } finally {
        await removeNotes(app, prefix)
      }
    },
  )

  galleryTest(
    'fills every breakpoint round-robin, left-aligns partial rows, keeps mixed-height masonry, and preserves positions on Show more',
    async ({ app, browser, gallery, screen }) => {
      const partial = await gallery(3)
      await browser.setViewport({ height: 1000, width: 1400 })
      await app.open(`/?q=${partial}`)
      const tracks = await browser.evaluate(() =>
        [...document.querySelectorAll('[data-gallery-column]')]
          .filter(track => track.getClientRects().length > 0)
          .map(track => ({
            cardWidth:
              track.firstElementChild?.getBoundingClientRect().width ?? null,
            width: track.getBoundingClientRect().width,
          })),
      )
      expect(tracks.map(track => track.cardWidth === null)).toEqual([
        false,
        false,
        false,
        true,
        true,
      ])
      for (const track of tracks) {
        expect(track.width).toBeCloseTo(tracks[0]?.width ?? 0, 0)
        if (track.cardWidth !== null) {
          expect(track.cardWidth).toBe(track.width)
        }
      }

      const mixed = await gallery(10, true)
      await app.open(`/?q=${mixed}`)
      for (const { width, columns } of viewports) {
        // biome-ignore lint/performance/noAwaitInLoops: check each breakpoint in order
        await browser.setViewport({ height: 1000, width })
        await expect
          .poll(async () => {
            const cards = await cardBoxes(browser)
            const xs = [...new Set(cards.map(card => card.x))].sort(
              (a, b) => a - b,
            )
            return [...cards]
              .sort((a, b) => b.name.localeCompare(a.name))
              .map(card => xs.indexOf(card.x))
          })
          .toEqual(Array.from({ length: 10 }, (_, index) => index % columns))
      }

      const desktopCards = await cardBoxes(browser)
      const xs = [...new Set(desktopCards.map(card => card.x))]
      const secondRow = xs.map(x => {
        const col = desktopCards.filter(card => card.x === x)
        expect(col).toHaveLength(2)
        const [first, second] = col
        assert(first && second, 'Expected two cards per column')
        expect(second.y - (first.y + first.height)).toBeCloseTo(16, 0)
        return second.y
      })
      expect(new Set(secondRow).size).toBeGreaterThan(1)

      const paged = await gallery(51)
      await app.open(`/?q=${paged}`)
      await waitForHydration(browser, 'input[type="search"]')
      await expect
        .poll(() =>
          browser.evaluate(() => document.querySelectorAll('article').length),
        )
        .toBe(48)
      const before = await cardBoxes(browser)
      await screen.getByRole('button', 'Show more').tap()
      await screen.getByRole('link', `${paged}-01`).waitFor()
      const after = await cardBoxes(browser)
      const existing = new Set(before.map(card => card.name))
      expect(after).toHaveLength(51)
      expect(after.filter(card => existing.has(card.name))).toEqual(before)
    },
  )

  galleryTest(
    'has no layout jump between server render and hydration across desktop and mobile',
    async ({ app, browser, gallery, unrelatedItem }) => {
      const prefix = await gallery(9, true)
      for (const [width, change] of [
        [390, unrelatedItem.publish],
        [1400, unrelatedItem.remove],
      ] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: compare one viewport at a time
        await browser.setViewport({ height: 1000, width })
        await app.open(`/?q=${prefix}`)
        await expect
          .poll(() =>
            browser.evaluate(() => document.querySelectorAll('article').length),
          )
          .toBe(9)
        await change()

        const comparison = await browser.evaluate(async () => {
          const frame = document.createElement('iframe')
          frame.sandbox.add('allow-same-origin')
          frame.style.cssText = `position:fixed;top:0;left:0;width:${window.innerWidth}px;height:${window.innerHeight}px;border:0`
          const loaded = new Promise<void>(resolve =>
            frame.addEventListener('load', () => resolve(), { once: true }),
          )
          frame.src = location.href
          document.body.appendChild(frame)
          try {
            await loaded
            const server = frame.contentDocument
            if (!server) {
              throw new Error('The server-rendered gallery did not load')
            }
            await Promise.all([document.fonts.ready, server.fonts.ready])
            const measure = (doc: Document) =>
              [...doc.querySelectorAll('article')]
                .filter(card => card.getClientRects().length > 0)
                .map(card => {
                  const {
                    x,
                    y,
                    width: w,
                    height,
                  } = card.getBoundingClientRect()
                  return {
                    height,
                    name:
                      card.querySelector('a')?.getAttribute('aria-label') ?? '',
                    width: w,
                    x,
                    y,
                  }
                })
            return {
              hydrated: measure(document),
              server: measure(server),
            }
          } finally {
            frame.remove()
          }
        })
        expect(comparison.server).toHaveLength(9)
        expect(comparison.hydrated).toEqual(comparison.server)
      }
    },
  )

  ownedTest(
    'crops tall card images and link covers to 2:3 centered in a populated five-column gallery while keeping shorter cards and detail view uncropped',
    async ({ app, browser, ownedPaths, screen }) => {
      const prefix = `Tall-${randomUUID().slice(0, 8)}`
      const spine = `${prefix}-spine`
      const linkCover = `${prefix}-link`
      const landscape = `${prefix}-landscape`
      ownedPaths.push(
        await publishImage({ app, browser, screen }, spine, {
          height: 1200,
          width: 200,
        }),
      )
      ownedPaths.push(
        await publishImage({ app, browser, screen }, linkCover, {
          height: 1200,
          width: 200,
        }),
      )
      ownedPaths.push(
        await publishImage({ app, browser, screen }, landscape, {
          height: 400,
          width: 800,
        }),
      )
      await executeLocalSql(
        app,
        `UPDATE item_media SET width = NULL, height = NULL WHERE item_id = (SELECT id FROM items WHERE description = '${linkCover}');
         UPDATE items SET type = 'link', source_url = 'https://example.com/${linkCover}' WHERE description = '${linkCover}';`,
      )

      const surrounding = `${prefix}-card`
      ownedPaths.push(
        ...(await seedLandscapes({ app, browser }, surrounding, 14)),
      )

      await browser.setViewport({ height: 1000, width: 1440 })
      await app.open(`/?q=${prefix}`)
      await waitForHydration(browser, 'input[type="search"]')
      const images = await galleryImages(browser)
      expect(images).toHaveLength(17)
      expect(new Set(images.map(({ x }) => x)).size).toBe(5)
      for (const { ratio } of images) {
        expect(ratio).toBeLessThanOrEqual(1.52)
      }
      for (const label of [spine, linkCover]) {
        // biome-ignore lint/performance/noAwaitInLoops: check each card image in turn
        const metrics = await cardImageMetrics(browser, label)
        expect(metrics.naturalHeight / metrics.naturalWidth).toBe(6)
        expect(metrics.height / metrics.width).toBeCloseTo(1.5, 1)
        expect(metrics.objectFit).toBe('cover')
        expect(metrics.objectPosition).toBe('50% 50%')
      }
      const wide = await cardImageMetrics(browser, landscape)
      expect(wide.height / wide.width).toBeCloseTo(0.5, 1)
      await expect(
        screen.getByRole('link', linkCover).getByText('example.com'),
      ).toBeVisible()

      await screen.getByRole('link', spine).tap()
      await screen.getByRole('dialog', spine).waitFor()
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
          fit: getComputedStyle(img).objectFit,
          ratio: rect.height / rect.width,
        }
      })
      expect(detail.fit).toBe('contain')
      expect(detail.ratio).toBeCloseTo(6, 1)
    },
  )

  ownedTest(
    'opens items in a floating desktop side panel or mobile bottom sheet and closes cleanly',
    async ({ app, browser, ownedPaths, screen }) => {
      const label = `Drawer shell ${randomUUID().slice(0, 8)}`
      ownedPaths.push(await publishNote({ app, screen }, label))

      await browser.setViewport({ height: 800, width: 1280 })
      await screen.getByRole('link', label).tap()
      const dialog = screen.getByRole('dialog', label)
      await expect(dialog).toBeVisible()
      await expect(dialog).toHaveAttribute('data-variant', 'floating')
      await expect(dialog).toHaveAttribute('data-swipe-axis', 'x')
      await screen.getByRole('button', 'Close').press('Escape')
      await expect(dialog).toBeHidden()
      await expect(browser).toHaveURL('/')

      await browser.setViewport({ height: 844, width: 390 })
      await screen.getByRole('link', label).tap()
      await expect(dialog).toBeVisible()
      await expect(dialog).toHaveAttribute('data-swipe-axis', 'y')
      await screen.getByRole('button', 'Close').tap()
      await expect(dialog).toBeHidden()
      await expect(browser).toHaveURL('/')
    },
  )
})
