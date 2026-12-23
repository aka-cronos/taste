import { randomUUID } from 'node:crypto'
import type { Browser, WebApp } from '@e2e-dev/web'
import { describe, test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { executeLocalSql } from './support/local-sql'

/** Publishes one note per text, as `<prefix>-01`, `<prefix>-02` and so on. */
const publishNotes = (app: WebApp, prefix: string, notes: string[]) => {
  const values = notes.map((note, index) => {
    const position = index + 1
    const id = `${prefix}-${String(position).padStart(2, '0')}`
    return `('${id}', 'note', '${id}', '${note}', 'manual', 'published', ${position}, ${position}, ${position})`
  })
  return executeLocalSql(
    app,
    `INSERT INTO items (id, type, title, note, origin, status, created_at, updated_at, published_at) VALUES ${values.join(', ')};`,
  )
}

/** Tags the first note `publishNotes` made for `prefix`, with that prefix. */
const tagFirstNote = (app: WebApp, prefix: string) =>
  executeLocalSql(
    app,
    `INSERT INTO tags (name, normalized_name) VALUES ('${prefix}', '${prefix}');
    INSERT INTO item_tags (item_id, tag_id) SELECT '${prefix}-01', id FROM tags WHERE normalized_name = '${prefix}';`,
  )

const removeNotes = (app: WebApp, prefix: string) =>
  executeLocalSql(
    app,
    `DELETE FROM items WHERE id GLOB '${prefix}-*';
    DELETE FROM tags WHERE normalized_name = '${prefix}';`,
  )

const galleryTest = test.extend<{
  gallery: (count: number, mixed?: boolean) => Promise<string>
  /** A tagged item outside the test's gallery, as another flow publishes. */
  unrelatedItem: { publish: () => Promise<void>; remove: () => Promise<void> }
}>({
  gallery: async ({ app }, use) => {
    const prefix = `masonry${randomUUID().replaceAll('-', '')}`
    try {
      await use(async (count, mixed = false) => {
        const notes = Array.from({ length: count }, (_, index) =>
          mixed
            ? 'A note about a design reference. '.repeat(index + 1)
            : 'A short design reference.',
        )
        await publishNotes(app, prefix, notes)
        // The gallery hides its tags filter when no published item has a tag.
        // One of ours keeps it there, whatever other flows publish or remove.
        await tagFirstNote(app, prefix)
        return prefix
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
          name: card.querySelector('a')?.getAttribute('aria-label') ?? '',
          x,
          y: y + scrollY,
          width,
          height,
        }
      })
  })
}

const viewports = [
  { width: 390, columns: 2 },
  { width: 700, columns: 3 },
  { width: 1100, columns: 4 },
  { width: 1400, columns: 5 },
]

describe('gallery masonry (#68)', { session: 'owner' }, () => {
  galleryTest(
    'fills the desktop gallery with six similar-height cards',
    async ({ app, browser, gallery }) => {
      const prefix = await gallery(6)
      await browser.setViewport({ width: 1400, height: 1000 })
      await app.open(`/?q=${prefix}`)

      const cards = await cardBoxes(browser)
      expect(cards).toHaveLength(6)
      expect(new Set(cards.map(card => card.x)).size).toBe(5)
    },
  )

  galleryTest(
    'With at least as many items as columns, every column has items at every breakpoint (no empty columns on the right).',
    async ({ app, browser, gallery }) => {
      const prefix = await gallery(9)
      await app.open(`/?q=${prefix}`)

      for (const { width, columns } of viewports) {
        // biome-ignore lint/performance/noAwaitInLoops: Each measurement uses the same browser at a different width.
        await browser.setViewport({ width, height: 1000 })
        await expect
          .poll(async () => {
            const cards = await cardBoxes(browser)
            const tracks = [...new Set(cards.map(card => card.x))].sort(
              (a, b) => a - b,
            )
            return [...cards]
              .sort((a, b) => b.name.localeCompare(a.name))
              .map(card => tracks.indexOf(card.x))
          })
          .toEqual(Array.from({ length: 9 }, (_, index) => index % columns))
      }
    },
  )

  galleryTest(
    'With fewer items than columns, items fill columns from the left at the same column width (no stretched cards), as #37 intended.',
    async ({ app, browser, gallery }) => {
      const prefix = await gallery(3)
      await browser.setViewport({ width: 1400, height: 1000 })
      await app.open(`/?q=${prefix}`)

      const tracks = await browser.evaluate(() =>
        [...document.querySelectorAll('[data-gallery-column]')]
          .filter(track => track.getClientRects().length > 0)
          .map(track => ({
            width: track.getBoundingClientRect().width,
            cardWidth:
              track.firstElementChild?.getBoundingClientRect().width ?? null,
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
    },
  )

  galleryTest(
    'Mixed-height cards keep the masonry look; #31 / #37 do not come back as a single stacked column.',
    async ({ app, browser, gallery }) => {
      const prefix = await gallery(10, true)
      await browser.setViewport({ width: 1400, height: 1000 })
      await app.open(`/?q=${prefix}`)

      const cards = await cardBoxes(browser)
      const xs = [...new Set(cards.map(card => card.x))]
      const tracks = xs.map(x => cards.filter(card => card.x === x))
      const secondRow = tracks.map(track => {
        expect(track).toHaveLength(2)
        const [first, second] = track
        if (!(first && second)) {
          throw new Error('Expected two cards in every column')
        }
        expect(second.y - (first.y + first.height)).toBeCloseTo(16, 0)
        return second.y
      })
      expect(tracks).toHaveLength(5)
      expect(new Set(secondRow).size).toBeGreaterThan(1)
    },
  )

  galleryTest(
    'Loading more items keeps existing cards in place.',
    async ({ app, browser, gallery, screen }) => {
      const prefix = await gallery(51)
      await browser.setViewport({ width: 1400, height: 1000 })
      await app.open(`/?q=${prefix}`)
      await expect
        .poll(() =>
          browser.evaluate(() => document.querySelectorAll('article').length),
        )
        .toBe(48)
      const before = await cardBoxes(browser)

      await screen.getByRole('button', 'Show more').tap()
      await screen.getByRole('link', `${prefix}-01`).waitFor()

      const after = await cardBoxes(browser)
      const existing = new Set(before.map(card => card.name))
      expect(before).toHaveLength(48)
      expect(after).toHaveLength(51)
      expect(after.filter(card => existing.has(card.name))).toEqual(before)
      const tracks = [...new Set(before.map(card => card.x))].sort(
        (a, b) => a - b,
      )
      expect(
        [3, 2, 1].map(
          number => after.find(card => card.name === `${prefix}-0${number}`)?.x,
        ),
      ).toEqual([tracks[3], tracks[4], tracks[0]])
    },
  )

  galleryTest(
    'No layout jump between server render and hydration.',
    async ({ app, browser, gallery, unrelatedItem }) => {
      const prefix = await gallery(9, true)

      // Another flow's tagged item comes or goes between the two renders.
      const cases = viewports.flatMap(({ width }) => [
        { change: unrelatedItem.publish, viewportWidth: width },
        { change: unrelatedItem.remove, viewportWidth: width },
      ])
      for (const { change, viewportWidth } of cases) {
        // biome-ignore lint/performance/noAwaitInLoops: Compare SSR and hydration at each width before resizing.
        await browser.setViewport({ width: viewportWidth, height: 1000 })
        await app.open(`/?q=${prefix}`)
        // The server renders all four layouts, 36 cards; hydration leaves one.
        await expect
          .poll(() =>
            browser.evaluate(() => document.querySelectorAll('article').length),
          )
          .toBe(9)
        await change()

        const comparison = await browser.evaluate(async () => {
          const frame = document.createElement('iframe')
          frame.sandbox.add('allow-same-origin')
          // Size the frame to the full viewport, scrollbar included, so its
          // own viewport (and scrollbar) matches the live page's.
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
                  const { x, y, width, height } = card.getBoundingClientRect()
                  return {
                    name:
                      card.querySelector('a')?.getAttribute('aria-label') ?? '',
                    x,
                    y,
                    width,
                    height,
                  }
                })
            return {
              serverCards: server.querySelectorAll('article').length,
              server: measure(server),
              hydrated: measure(document),
            }
          } finally {
            frame.remove()
          }
        })
        expect(comparison.serverCards).toBe(36)
        expect(comparison.server).toHaveLength(9)
        expect(comparison.hydrated).toEqual(comparison.server)
      }
    },
  )
})
