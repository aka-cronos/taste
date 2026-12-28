import { randomUUID } from 'node:crypto'
import type { Browser, WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import type { QueryClient } from '@tanstack/react-query'
import { expect } from 'e2e'
import { z } from 'zod'
import { holdResponse, waitForHydration } from './support/hydration'
import { executeLocalSql } from './support/local-sql'
import { ownedTest } from './support/owned'
import { seedItems } from './support/seed-items'

const label = 'Verification field notes'
const rpc = '**/_serverFn/**'
const serverFunctionSchema = z.object({ export: z.string() })

function serverFunction(url: string) {
  const token = new URL(url).pathname.split('/').at(-1) ?? ''
  const { export: name } = serverFunctionSchema.parse(
    JSON.parse(Buffer.from(token, 'base64url').toString()),
  )
  return name.split('_createServerFn_')[0] ?? ''
}

async function failReads(browser: Browser, ...names: string[]) {
  await browser.route({ method: 'GET', url: rpc }, async route => {
    if (names.includes(serverFunction(route.request.url))) {
      await route.abort()
    } else {
      await route.fallback()
    }
  })
}

async function refreshActiveQueries(browser: Browser) {
  await browser.clock.setFixedTime(
    await browser.evaluate(() => Date.now() + 60_000),
  )
  await browser.evaluate(() =>
    window.dispatchEvent(new Event('visibilitychange')),
  )
}

function waitForRead(
  browser: Browser,
  id: string,
  resource: 'item' | 'item-collections',
  status: 'error' | 'success',
) {
  // Ensure a silent failure has settled before looking at the UI.
  return expect
    .poll(() =>
      browser.evaluate(
        ({ itemId, queryResource }) => {
          const client: QueryClient | undefined =
            window.__TSR_ROUTER__?.options.context?.queryClient
          return (
            client
              ?.getQueryCache()
              .getAll()
              .find(
                ({ queryKey }) =>
                  queryKey[0] === 'owner' &&
                  queryKey[2] === queryResource &&
                  queryKey[3] === itemId,
              )?.state.status ?? null
          )
        },
        { itemId: id, queryResource: resource },
      ),
    )
    .toBe(status)
}

async function createItem(app: WebApp, ownedPaths: string[]) {
  const id = randomUUID()
  const path = `/items/${id}`
  await seedItems(app, [
    { id, title: label, note: 'Synthetic verification note' },
  ])
  ownedPaths.push(path)
  return { id, path }
}

async function openDrawer(app: WebApp, browser: Browser, path: string) {
  await app.open('/')
  const link = `a[href="${path}"]`
  await expect(browser.locator(link)).toHaveCount(1, { timeout: 30_000 })
  await waitForHydration(browser, link)
  await browser.locator(link).tap()
}

describe('Item refresh failures', { session: 'owner' }, () => {
  ownedTest(
    'keeps a draft through a failed drawer refresh and the next successful refresh',
    async ({ app, browser, screen, ownedPaths }) => {
      const { id, path } = await createItem(app, ownedPaths)
      await openDrawer(app, browser, path)
      const drawer = screen.getByRole('dialog')
      const title = drawer.getByRole('textbox', 'Title')
      await drawer.getByRole('button', 'Edit item').tap()
      await title.fill('Unsaved field notes')

      await failReads(browser, 'getOwnerItem')
      await refreshActiveQueries(browser)
      await waitForRead(browser, id, 'item', 'error')

      await expect(title).toHaveValue('Unsaved field notes')
      await browser.unroute({ method: 'GET', url: rpc })
      await refreshActiveQueries(browser)
      await waitForRead(browser, id, 'item', 'success')
      await expect(title).toHaveValue('Unsaved field notes')
    },
  )

  ownedTest(
    'shows saved drawer values when the refresh after the save fails',
    async ({ app, browser, screen, ownedPaths }) => {
      const { id, path } = await createItem(app, ownedPaths)
      await openDrawer(app, browser, path)
      const drawer = screen.getByRole('dialog')
      await drawer.getByRole('button', 'Edit item').tap()
      await drawer.getByRole('textbox', 'Title').fill('Saved field notes')
      await failReads(browser, 'getOwnerItem')
      await drawer.getByRole('button', 'Save changes').tap()

      await waitForRead(browser, id, 'item', 'error')
      await expect(
        drawer.getByRole('heading', 'Saved field notes'),
      ).toBeVisible()
      await expect(drawer.getByRole('button', 'Edit item')).toBeVisible()
      await browser.unroute({ method: 'GET', url: rpc })
      await app.open(path)
      await expect(
        screen.getByRole('heading', 'Saved field notes'),
      ).toBeVisible()
    },
  )

  ownedTest(
    'shows a drawer load error when only the card data was available',
    async ({ app, browser, screen, ownedPaths }) => {
      const { path } = await createItem(app, ownedPaths)
      await failReads(browser, 'getOwnerItem')
      await openDrawer(app, browser, path)

      const drawer = screen.getByRole('dialog', 'Could not load the item')
      await expect(drawer.getByText('Please try again.')).toBeVisible()
      await expect(screen.getByRole('button', 'Edit item')).toHaveCount(0)
    },
  )

  ownedTest(
    'keeps a standalone draft and the saved membership when both reads fail',
    async ({ app, browser, screen, ownedPaths }) => {
      const { id, path } = await createItem(app, ownedPaths)
      const collection = randomUUID()
      await executeLocalSql(
        app,
        `INSERT INTO collections (id, name, created_at)
         VALUES ('${collection}', 'Verification shelf', ${Date.now()});
         INSERT INTO collection_items (collection_id, item_id, added_at)
         VALUES ('${collection}', '${id}', ${Date.now()});`,
      )
      try {
        await app.open(path)
        await waitForHydration(browser, '#edit button')
        await screen.getByRole('button', 'Edit item').tap()
        const title = screen.getByRole('textbox', 'Title')
        const remove = screen.getByRole(
          'button',
          'Remove from Verification shelf',
        )
        await title.fill('Standalone draft')
        await remove.waitFor()
        await failReads(browser, 'getOwnerItem', 'getItemCollections')
        await remove.tap()

        await waitForRead(browser, id, 'item', 'error')
        await waitForRead(browser, id, 'item-collections', 'error')
        await expect(screen.getByRole('combobox', 'Collections')).toBeEditable()
        await expect(remove).toHaveCount(0)
        await expect(title).toHaveValue('Standalone draft')
        expect(
          await executeLocalSql(
            app,
            `SELECT item_id FROM collection_items WHERE collection_id='${collection}';`,
          ),
        ).toEqual([])
      } finally {
        await executeLocalSql(
          app,
          `DELETE FROM collections WHERE id='${collection}';`,
        )
      }
    },
  )

  ownedTest(
    'shows a Collections load error when memberships have never loaded',
    async ({ app, browser, screen, ownedPaths }) => {
      const { path } = await createItem(app, ownedPaths)
      await failReads(browser, 'getItemCollections')
      await openDrawer(app, browser, path)

      const drawer = screen.getByRole('dialog', label)
      await expect(
        drawer.getByText('Could not load the collections. Please try again.'),
      ).toBeVisible()
      await expect(drawer.getByRole('button', 'Edit item')).toBeVisible()
    },
  )

  ownedTest(
    'lets the owner close the drawer while a post-save refresh is pending, while unsaved edits and an active save still block',
    async ({ app, browser, screen, ownedPaths }) => {
      const { path } = await createItem(app, ownedPaths)
      await openDrawer(app, browser, path)
      const drawer = screen.getByRole('dialog')
      await drawer.getByRole('button', 'Edit item').tap()
      await drawer.getByRole('textbox', 'Title').fill('Pending refresh draft')

      await drawer.getByRole('button', 'Close', { exact: true }).tap()
      const discard = screen.getByRole('alertdialog', 'Discard changes?')
      await expect(discard).toBeVisible()
      await discard.getByRole('button', 'Keep editing').tap()
      await expect(discard).toBeHidden()

      const saveRequested = holdResponse()
      const saveResponse = holdResponse()
      const refreshResponse = holdResponse()
      await browser.route(rpc, async route => {
        const fn = serverFunction(route.request.url)
        if (fn === 'saveItemEdits') {
          saveRequested.release()
          await saveResponse.pending
        } else if (fn === 'getOwnerItem' && route.request.method === 'GET') {
          await refreshResponse.pending
        }
        await route.continue()
      })
      try {
        await drawer.getByRole('button', 'Save changes').tap()
        await saveRequested.pending
        await drawer.getByRole('button', 'Close', { exact: true }).tap()
        await expect(drawer).toBeVisible()
        await expect(screen.getByRole('alertdialog')).toHaveCount(0)

        saveResponse.release()
        await expect(
          drawer.getByRole('heading', 'Pending refresh draft'),
        ).toBeVisible()
        await drawer.getByRole('button', 'Close', { exact: true }).tap()
        await expect(drawer).toBeHidden()
      } finally {
        saveResponse.release()
        refreshResponse.release()
        await browser.unroute(rpc)
      }
    },
  )
})
