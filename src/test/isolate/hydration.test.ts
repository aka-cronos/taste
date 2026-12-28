import { JSDOM } from 'jsdom'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { ownerCollections } from '@/lib/collections/store'
import { ownerItems } from '@/lib/items/store'
import { startColdIsolate } from '@/test/isolate/start'
import { fakeBucket } from '@/test/items'

const PAGE_SIZE = 48
/** What the inline scripts use and jsdom lacks. */
const PAGE_GLOBALS = {
  matchMedia: () => ({ matches: false }),
  ReadableStream,
}
const TAIL = 'x'.repeat(120)

const hydratedQueries = z.object({
  dehydratedData: z.object({
    query: z.object({
      initial: z.array(
        z.object({
          queryKey: z.array(z.unknown()),
          state: z.object({ data: z.unknown() }),
        }),
      ),
    }),
  }),
})

const itemPages = z.object({
  pages: z.array(
    z.object({
      items: z.array(z.looseObject({ id: z.string() })),
      nextCursor: z.string(),
    }),
  ),
})

/**
 * What a page's inline scripts hand to the app in the browser. They go through
 * an HTML parser, which turns a raw NUL in a script into U+FFFD.
 */
function hydrationData(html: string) {
  const { window } = new JSDOM(html, {
    beforeParse: page => Object.assign(page, PAGE_GLOBALS),
    runScripts: 'dangerously',
  })
  const router = window.$_TSR?.router
  return {
    matches: router?.matches ?? [],
    queries: hydratedQueries.parse(router).dehydratedData.query.initial,
  }
}

it.each(['deleted', 'renamed'] as const)(
  'a collection opened at its title-desc URL goes on after a last item whose title holds a NUL and is %s',
  async change => {
    await using isolate = await startColdIsolate()
    const { db } = isolate
    const store = ownerItems({ bucket: fakeBucket(), db })
    const collections = ownerCollections(db)
    // The second is plain text that only looks like an escaped NUL.
    const name = 'Posters\0A \\x00'
    const { id } = await collections.create({ description: '', name })
    const titles = {
      after: `Poster\0a${TAIL}`,
      before: `Poster\0z${TAIL}`,
      boundary: `Poster\0m${TAIL}`,
      ...Object.fromEntries(
        Array.from({ length: PAGE_SIZE - 2 }, (_, index) => [
          `filler-${index}`,
          `Zebra ${index}`,
        ]),
      ),
    }
    await db.batch(
      Object.entries(titles).flatMap(([item, title]) => [
        db
          .prepare(
            `INSERT INTO items (id, type, title, origin, status, created_at,
               updated_at, published_at)
             VALUES (?, 'note', ?, 'manual', 'published', 1, 1, 1)`,
          )
          .bind(item, title),
        db
          .prepare(
            `INSERT INTO collection_items (collection_id, item_id, added_at)
             VALUES (?, ?, 1)`,
          )
          .bind(id, item),
      ]),
    )

    const sort = 'title-desc'
    const { body } = await isolate.fetch(`/collections/${id}?sort=${sort}`, {
      headers: { cookie: await isolate.ownerCookie() },
    })
    const { matches, queries } = hydrationData(body)
    const list = queries.find(
      ({ queryKey }) => queryKey[2] === 'collection-items',
    )
    const [page] = itemPages.parse(list?.state.data).pages
    expect(page?.items).toHaveLength(PAGE_SIZE)

    if (change === 'deleted') {
      await store.remove(['boundary'])
    } else {
      await store.update('boundary', { title: 'Zzz moved' })
    }
    const next = await collections.items(id, { cursor: page?.nextCursor, sort })
    expect(next.items.map(item => item.id)).toEqual(['after'])
    expect(page?.items.at(-1)).toMatchObject({
      id: 'boundary',
      title: titles.boundary,
    })
    // Loader data shares the scripts with the queries.
    expect(matches.at(-1)?.l).toEqual({ name })
  },
  30_000,
)
