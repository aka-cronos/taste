import { randomUUID } from 'node:crypto'
import type { Browser, WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import type { Screen } from 'e2e'
import { expect } from 'e2e'
import { waitForEditForm, waitForHydration } from './support/hydration'
import { executeLocalSql } from './support/local-sql'
import {
  deleteItemFromPage,
  ownedTest,
  waitForItemInteractivity,
} from './support/owned'
import { seedItems } from './support/seed-items'

const PAGE_SIZE = 48
const NUL_TAIL = 'x'.repeat(120)

const renderedHrefs = (browser: Browser) =>
  browser.evaluate(() =>
    Array.from(document.querySelectorAll('main article a'))
      .filter(
        anchor => anchor instanceof HTMLElement && anchor.offsetParent !== null,
      )
      .map(anchor => anchor.getAttribute('href')),
  )

const seedNulCollection = async (
  app: WebApp,
  ownedPaths: string[],
  collectionId: string,
  name: string,
) => {
  const fillerItems = Array.from({ length: PAGE_SIZE - 2 }, (_, index) => {
    const label = String(index).padStart(2, '0')
    return {
      at: index + 1,
      id: `${collectionId}-f${label}`,
      note: 'Filler item',
      title: `Zebra ${label}`,
    }
  })
  const beforeId = `${collectionId}-before`
  const boundaryId = `${collectionId}-boundary`
  const afterId = `${collectionId}-after`

  await seedItems(app, fillerItems)
  for (const item of fillerItems) {
    ownedPaths.push(`/items/${item.id}`)
  }
  ownedPaths.push(
    `/items/${beforeId}`,
    `/items/${boundaryId}`,
    `/items/${afterId}`,
  )

  await executeLocalSql(
    app,
    `INSERT INTO collections (id, name, created_at) VALUES ('${collectionId}', '${name}', 1);
     INSERT INTO items (id, type, title, origin, status, created_at, updated_at, published_at)
     VALUES ('${beforeId}', 'note', 'Poster' || char(0) || 'z${NUL_TAIL}', 'manual', 'published', 100, 100, 100),
            ('${boundaryId}', 'note', 'Poster' || char(0) || 'm${NUL_TAIL}', 'manual', 'published', 101, 101, 101),
            ('${afterId}', 'note', 'Poster' || char(0) || 'a${NUL_TAIL}', 'manual', 'published', 102, 102, 102);
     INSERT INTO collection_items (collection_id, item_id, added_at)
     SELECT '${collectionId}', id, created_at FROM items WHERE id GLOB '${collectionId}-*';`,
  )

  const [stored] = await executeLocalSql(
    app,
    `SELECT hex(substr(CAST(title AS BLOB), 1, 8)) AS prefixHex,
            length(CAST(title AS BLOB)) AS byteLength
     FROM items
     WHERE id = '${boundaryId}';`,
  )
  expect(stored?.prefixHex).toBe('506F73746572006D')
  expect(stored?.byteLength).toBe(128)

  return { afterId, beforeId, boundaryId }
}

const openTitleDescPage = async (
  app: WebApp,
  browser: Browser,
  screen: Screen,
  collectionId: string,
  entry: 'client-sort' | 'direct-url',
  afterId: string,
  boundaryId: string,
) => {
  if (entry === 'direct-url') {
    await app.open(`/collections/${collectionId}?sort=title-desc`)
    await waitForHydration(browser, 'main button')
  } else {
    await app.open(`/collections/${collectionId}`)
    await waitForHydration(browser, 'select')
    await screen
      .getByRole('combobox', 'Sort by')
      .selectOption({ label: 'Title Z–A' })
    await expect
      .poll(async () => new URL(await browser.url()).searchParams.get('sort'))
      .toBe('title-desc')
  }

  await expect
    .poll(async () => {
      const hrefs = await renderedHrefs(browser)
      return (
        hrefs.length === PAGE_SIZE &&
        hrefs.includes(`/items/${boundaryId}`) &&
        !hrefs.includes(`/items/${afterId}`)
      )
    })
    .toBe(true)
}

const verifyBoundaryMutation = async (
  app: WebApp,
  browser: Browser,
  screen: Screen,
  ownedPaths: string[],
  entry: 'client-sort' | 'direct-url',
  mutation: 'delete' | 'rename',
) => {
  const collectionId = `col161-${randomUUID().slice(0, 8)}`
  try {
    const { afterId, beforeId, boundaryId } = await seedNulCollection(
      app,
      ownedPaths,
      collectionId,
      `NUL ${mutation} ${entry} ${collectionId}`,
    )

    await openTitleDescPage(
      app,
      browser,
      screen,
      collectionId,
      entry,
      afterId,
      boundaryId,
    )

    await browser.newTab()
    const [collectionTab, mutationTab] = await browser.tabs()
    const boundaryPath = `/items/${boundaryId}`
    if (mutation === 'delete') {
      await deleteItemFromPage({ app, browser, screen }, boundaryPath)
    } else {
      await app.open(boundaryPath)
      await waitForItemInteractivity(browser)
      await screen.getByRole('button', 'Edit item').tap()
      await waitForEditForm(screen)
      await screen.getByRole('textbox', 'Title').fill('Zzz moved boundary')
      await screen.getByRole('button', 'Save changes').tap()
      await expect(
        screen.getByRole('heading', 'Zzz moved boundary'),
      ).toBeVisible()
    }
    await mutationTab?.close()
    await collectionTab?.activate()

    const showMore = screen.getByRole('button', 'Show more')
    await showMore.tap()
    await expect
      .poll(async () =>
        (await renderedHrefs(browser)).includes(`/items/${afterId}`),
      )
      .toBe(true)
    await expect(showMore).toHaveCount(0)

    const finalHrefs = await renderedHrefs(browser)
    expect(finalHrefs).toHaveLength(PAGE_SIZE + 1)
    expect(new Set(finalHrefs).size).toBe(PAGE_SIZE + 1)
    expect(
      finalHrefs.filter(href => href === `/items/${beforeId}`),
    ).toHaveLength(1)
    expect(
      finalHrefs.filter(href => href === `/items/${afterId}`),
    ).toHaveLength(1)
  } finally {
    await executeLocalSql(
      app,
      `DELETE FROM collections WHERE id = '${collectionId}';`,
    )
  }
}

const verifyOrdinaryPagination = async (
  app: WebApp,
  browser: Browser,
  screen: Screen,
  ownedPaths: string[],
  sort: 'added-desc' | 'title-asc' | 'title-desc',
) => {
  const collectionId = `col161-ord-${randomUUID().slice(0, 8)}`
  const total = PAGE_SIZE + 1
  const items = Array.from({ length: total }, (_, index) => {
    const label = String(index + 1).padStart(2, '0')
    return {
      at: index + 1,
      id: `${collectionId}-${label}`,
      note: 'Ordinary pagination item',
      title: `Ordinary item ${label}`,
    }
  })

  try {
    await seedItems(app, items)
    for (const item of items) {
      ownedPaths.push(`/items/${item.id}`)
    }
    await executeLocalSql(
      app,
      `INSERT INTO collections (id, name, created_at)
       VALUES ('${collectionId}', 'Ordinary ${sort} ${collectionId}', 1);
       INSERT INTO collection_items (collection_id, item_id, added_at)
       SELECT '${collectionId}', id, created_at * 10 FROM items WHERE id GLOB '${collectionId}-*';`,
    )

    const expectedLastId =
      sort === 'title-asc' ? `${collectionId}-${total}` : `${collectionId}-01`
    const query = sort === 'added-desc' ? '' : `?sort=${sort}`
    await app.open(`/collections/${collectionId}${query}`)
    await waitForHydration(browser, 'main button')

    await expect
      .poll(async () => {
        const hrefs = await renderedHrefs(browser)
        return (
          hrefs.length === PAGE_SIZE &&
          !hrefs.includes(`/items/${expectedLastId}`)
        )
      })
      .toBe(true)

    const showMore = screen.getByRole('button', 'Show more')
    await showMore.tap()
    await expect
      .poll(async () =>
        (await renderedHrefs(browser)).includes(`/items/${expectedLastId}`),
      )
      .toBe(true)
    await expect(showMore).toHaveCount(0)

    const finalHrefs = await renderedHrefs(browser)
    expect(finalHrefs).toHaveLength(total)
    expect(new Set(finalHrefs).size).toBe(total)
  } finally {
    await executeLocalSql(
      app,
      `DELETE FROM collections WHERE id = '${collectionId}';`,
    )
  }
}

describe('Collection Title Z–A pagination past NUL titles (#161)', {
  session: 'owner',
}, () => {
  ownedTest(
    'Title Z–A continues after deleting a 100+ char NUL boundary item when opening the sorted URL directly',
    async ({ app, browser, ownedPaths, screen }) => {
      await verifyBoundaryMutation(
        app,
        browser,
        screen,
        ownedPaths,
        'direct-url',
        'delete',
      )
    },
  )

  ownedTest(
    'Title Z–A continues after deleting a 100+ char NUL boundary item when selecting Title Z–A in the page',
    async ({ app, browser, ownedPaths, screen }) => {
      await verifyBoundaryMutation(
        app,
        browser,
        screen,
        ownedPaths,
        'client-sort',
        'delete',
      )
    },
  )

  ownedTest(
    'Title Z–A continues after renaming a 100+ char NUL boundary item when opening the sorted URL directly',
    async ({ app, browser, ownedPaths, screen }) => {
      await verifyBoundaryMutation(
        app,
        browser,
        screen,
        ownedPaths,
        'direct-url',
        'rename',
      )
    },
  )

  ownedTest(
    'Title Z–A continues after renaming a 100+ char NUL boundary item when selecting Title Z–A in the page',
    async ({ app, browser, ownedPaths, screen }) => {
      await verifyBoundaryMutation(
        app,
        browser,
        screen,
        ownedPaths,
        'client-sort',
        'rename',
      )
    },
  )

  ownedTest(
    'Ordinary Title A–Z pagination without NUL characters behaves unchanged',
    async ({ app, browser, ownedPaths, screen }) => {
      await verifyOrdinaryPagination(
        app,
        browser,
        screen,
        ownedPaths,
        'title-asc',
      )
    },
  )

  ownedTest(
    'Ordinary Title Z–A pagination without NUL characters behaves unchanged',
    async ({ app, browser, ownedPaths, screen }) => {
      await verifyOrdinaryPagination(
        app,
        browser,
        screen,
        ownedPaths,
        'title-desc',
      )
    },
  )

  ownedTest(
    'Ordinary numeric cursor pagination (Newest added) without NUL characters behaves unchanged',
    async ({ app, browser, ownedPaths, screen }) => {
      await verifyOrdinaryPagination(
        app,
        browser,
        screen,
        ownedPaths,
        'added-desc',
      )
    },
  )
})
