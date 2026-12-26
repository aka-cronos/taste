import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import { executeLocalSql } from './support/local-sql'
import {
  callTool,
  mcpAccessToken,
  savedItemIdSchema,
  toolData,
} from './support/mcp'
import {
  ownedInboxWriterTest,
  ownedTest,
  waitForItemInteractivity,
} from './support/owned'
import { publishNote } from './support/publish-note'

const withCollectionFixtures = (base: typeof ownedTest) =>
  base.extend<{
    addToCollection: (path: string, name: string) => Promise<void>
    createCollection: (
      name: string,
      checkRequiredName?: boolean,
    ) => Promise<string>
    expectMembershipSaved: (name: string, member: boolean) => Promise<void>
  }>({
    addToCollection: async ({ app, expectMembershipSaved, screen }, use) => {
      await use(async (path, name) => {
        await app.open(path)
        const field = screen.getByRole('combobox', 'Collections')
        await expect(field).toBeEditable()
        await field.fill(name)
        await screen.getByRole('option', name, { exact: true }).tap()
        await expectMembershipSaved(name, true)
      })
    },
    createCollection: async ({ app, browser, screen }, use) => {
      const ids = new Set<string>()
      const newButton = screen.getByRole('button', 'New collection')
      const newDialog = screen.getByRole('dialog', 'New collection')
      const submit = newDialog.getByRole('button', 'Create collection')
      try {
        await use(async (name, checkRequiredName) => {
          await app.open('/collections')
          await waitForHydration(browser, 'main button')
          await newButton.tap()
          await expect(newDialog).toBeVisible()
          if (checkRequiredName) {
            await submit.tap()
            await expect(newDialog.getByText('Enter a name.')).toBeVisible()
          }
          await newDialog.getByRole('textbox', 'Name').fill(name)
          await submit.tap()
          await expect(
            screen.getByRole('heading', name, { exact: true }),
          ).toBeVisible()
          const path = new URL(await browser.url()).pathname
          ids.add(path.slice('/collections/'.length))
          return path
        })
      } finally {
        if (ids.size > 0) {
          const quoted = [...ids].map(id => `'${id}'`).join(', ')
          await executeLocalSql(
            app,
            `DELETE FROM collections WHERE id IN (${quoted});`,
          )
        }
      }
    },
    expectMembershipSaved: async ({ browser, screen }, use) => {
      await use(async (name, member) => {
        const chip = browser.locator(`[aria-label="Remove from ${name}"]`)
        await expect(chip).toHaveCount(member ? 1 : 0)
        await expect(screen.getByRole('combobox', 'Collections')).toBeEditable()
        await expect(chip).toHaveCount(member ? 1 : 0)
      })
    },
  })

const collectionTest = withCollectionFixtures(ownedTest)
const collectionInboxTest = withCollectionFixtures(ownedInboxWriterTest)

describe('Private collections', { session: 'owner' }, () => {
  collectionTest(
    'requires a name, persists edits, and preserves tagged items on deletion',
    async ({
      app,
      browser,
      screen,
      ownedPaths,
      createCollection,
      addToCollection,
    }) => {
      const name = `Field notes ${randomUUID()}`
      const renamed = `Field journal ${randomUUID()}`
      const title = `Collection evidence ${randomUUID()}`
      const path = await createCollection(name, true)
      const tag = `field-${randomUUID()}`
      const item = await publishNote({ app, screen }, title, { tags: [tag] })
      ownedPaths.push(item)
      await addToCollection(item, name)

      await app.open(path)
      await waitForHydration(browser, 'main button')
      await screen.getByRole('button', 'Edit collection').tap()
      const edit = screen.getByRole('dialog', 'Edit collection')
      await expect(edit).toBeVisible()
      await edit.getByRole('textbox', 'Name').fill(renamed)
      await edit
        .getByRole('textbox', 'Description (optional)')
        .fill('Synthetic field notes.')
      await edit.getByRole('button', 'Save changes').tap()
      await expect(screen.getByRole('heading', renamed)).toBeVisible()
      await browser.reload()
      await expect(screen.getByRole('heading', renamed)).toBeVisible()
      await expect(screen.getByText('Synthetic field notes.')).toBeVisible()
      await expect(
        screen.getByText('1 item · Private, only you can see this'),
      ).toBeVisible()
      expect(new URL(await browser.url()).pathname).toBe(path)

      await waitForHydration(browser, 'main button')
      await screen.getByRole('button', 'Delete collection').tap()
      await screen
        .getByRole('alertdialog')
        .getByRole('button', 'Delete collection')
        .tap()
      await expect(
        screen.getByRole('heading', 'Collections', { exact: true }),
      ).toBeVisible()
      await expect(screen.getByRole('heading', renamed)).toHaveCount(0)

      await app.open(item)
      await expect(
        screen.getByRole('list', 'Tags').getByText(tag),
      ).toBeVisible()
    },
  )

  collectionInboxTest(
    'persists an inbox item in two collections and cleans up memberships on removal and discard',
    async ({
      app,
      browser,
      screen,
      ownedPaths,
      createCollection,
      addToCollection,
      expectMembershipSaved,
    }) => {
      const first = `First shelf ${randomUUID()}`
      const second = `Second shelf ${randomUUID()}`
      const title = `Inbox evidence ${randomUUID()}`
      const firstPath = await createCollection(first)
      const secondPath = await createCollection(second)
      const token = await mcpAccessToken({ app, browser, screen })
      const { item } = expect(
        toolData(
          await callTool(app, token, 'save_item', {
            description: 'Synthetic inbox item for collection verification.',
            note: title,
            title,
            type: 'note',
          }),
        ),
      ).toMatchSchema(savedItemIdSchema)
      const path = `/items/${item.id}`
      ownedPaths.push(path)
      await addToCollection(path, first)
      await addToCollection(path, second)
      await browser.reload()
      await expect(
        browser.locator(`[aria-label="Remove from ${first}"]`),
      ).toBeVisible()
      await expect(
        browser.locator(`[aria-label="Remove from ${second}"]`),
      ).toBeVisible()

      await browser.locator(`[aria-label="Remove from ${first}"]`).tap()
      await expectMembershipSaved(first, false)
      await app.open(firstPath)
      await expect(
        screen.getByText('0 items · Private, only you can see this'),
      ).toBeVisible()
      await app.open(secondPath)
      await expect(screen.getByRole('link', title)).toBeVisible()
      await expect(
        screen.getByRole('article').getByText('Inbox', { exact: true }),
      ).toBeVisible()

      await app.open(path)
      await waitForItemInteractivity(browser)
      await screen.getByRole('button', 'Discard item').tap()
      await screen
        .getByRole('alertdialog')
        .getByRole('button', 'Discard', { exact: true })
        .tap()
      await expect(
        screen.getByRole('heading', 'Taste', { exact: true }),
      ).toBeVisible()

      await app.open(secondPath)
      await expect(
        screen.getByText('0 items · Private, only you can see this'),
      ).toBeVisible()
    },
  )

  collectionTest(
    'sorts by added time and title, keeps type/tag/text filters active on reload, and paginates past 48 items',
    async ({ app, browser, screen }) => {
      const collectionId = `col-${randomUUID()}`
      const name = `Filter shelf ${randomUUID()}`
      const alphaId = `${collectionId}-alpha`
      const zetaId = `${collectionId}-zeta`
      const untitledId = `${collectionId}-untitled`
      const alphaTitle = `Alpha evidence ${randomUUID().slice(0, 8)}`
      const zetaTitle = `Zeta evidence ${randomUUID().slice(0, 8)}`
      const noteTag = `filter-${randomUUID().slice(0, 8)}`
      const path = `/collections/${collectionId}`

      try {
        await executeLocalSql(
          app,
          `INSERT INTO collections (id, name, created_at) VALUES ('${collectionId}', '${name}', 1);
           INSERT INTO items (id, type, title, note, origin, status, created_at, updated_at, published_at)
           VALUES ('${alphaId}', 'note', '${alphaTitle}', '${alphaTitle}', 'manual', 'published', 1, 1, 1),
                  ('${zetaId}', 'note', '${zetaTitle}', '${zetaTitle}', 'manual', 'published', 2, 2, 2),
                  ('${untitledId}', 'note', NULL, 'Untitled evidence', 'manual', 'published', 3, 3, 3);
           INSERT INTO tags (name, normalized_name) VALUES ('${noteTag}', '${noteTag}');
           INSERT INTO item_tags (item_id, tag_id)
           SELECT '${untitledId}', id FROM tags WHERE normalized_name = '${noteTag}';
           INSERT INTO collection_items (collection_id, item_id, added_at)
           VALUES ('${collectionId}', '${alphaId}', 100),
                  ('${collectionId}', '${zetaId}', 200),
                  ('${collectionId}', '${untitledId}', 300);`,
        )

        await app.open('/collections')
        await expect(browser.locator(`a[href="${path}"] img`)).toHaveCount(0)

        const visibleHrefs = () =>
          browser.evaluate(() =>
            Array.from(document.querySelectorAll('main article a'))
              .filter(
                anchor =>
                  anchor instanceof HTMLElement && anchor.offsetParent !== null,
              )
              .map(anchor => anchor.getAttribute('href')),
          )

        await app.open(path)
        await waitForHydration(browser, 'select')
        await expect
          .poll(visibleHrefs)
          .toEqual([
            `/items/${untitledId}`,
            `/items/${zetaId}`,
            `/items/${alphaId}`,
          ])

        await screen
          .getByRole('combobox', 'Sort by')
          .selectOption({ label: 'Oldest added' })
        await expect
          .poll(visibleHrefs)
          .toEqual([
            `/items/${alphaId}`,
            `/items/${zetaId}`,
            `/items/${untitledId}`,
          ])

        await screen
          .getByRole('combobox', 'Sort by')
          .selectOption({ label: 'Title A–Z' })
        await expect
          .poll(visibleHrefs)
          .toEqual([
            `/items/${alphaId}`,
            `/items/${zetaId}`,
            `/items/${untitledId}`,
          ])

        await screen
          .getByRole('combobox', 'Sort by')
          .selectOption({ label: 'Title Z–A' })
        await expect
          .poll(visibleHrefs)
          .toEqual([
            `/items/${zetaId}`,
            `/items/${alphaId}`,
            `/items/${untitledId}`,
          ])

        await screen
          .getByRole('combobox', 'Tags (match all selected)')
          .fill(noteTag)
        await screen.getByRole('option', noteTag).tap()
        await expect.poll(visibleHrefs).toEqual([`/items/${untitledId}`])

        await app.open(path)
        await waitForHydration(browser, 'input[type="search"]')
        await screen
          .getByRole('combobox', 'Type')
          .selectOption({ label: 'Link' })
        const search = screen.getByRole('searchbox', 'Search')
        await search.fill(alphaTitle)
        await search.press('Enter')
        await expect
          .poll(async () => new URL(await browser.url()).searchParams.get('q'))
          .toBe(alphaTitle)
        await browser.reload()
        await expect(screen.getByRole('combobox', 'Type')).toHaveValue('link')
        await expect(screen.getByRole('searchbox', 'Search')).toHaveValue(
          alphaTitle,
        )
        await expect(screen.getByRole('link', alphaTitle)).toHaveCount(0)

        // Pagination past 48 items.
        const extra = Array.from({ length: 48 }, (_, index) => {
          const pos = index + 4
          return `('${collectionId}-p${pos}', 'note', 'Page item ${pos}', 'Paging note', 'manual', 'published', ${pos}, ${pos}, ${pos})`
        })
        await executeLocalSql(
          app,
          `INSERT INTO items (id, type, title, note, origin, status, created_at, updated_at, published_at)
           VALUES ${extra.join(', ')};
           INSERT INTO collection_items (collection_id, item_id, added_at)
           SELECT '${collectionId}', id, published_at + 1000 FROM items WHERE id GLOB '${collectionId}-p*';`,
        )
        await app.open(path)
        await expect
          .poll(() =>
            browser.evaluate(() => document.querySelectorAll('article').length),
          )
          .toBe(48)
        const showMore = screen.getByRole('button', 'Show more')
        await showMore.tap()
        await expect(screen.getByRole('link', alphaTitle)).toBeVisible()
        await expect(showMore).toHaveCount(0)
      } finally {
        await executeLocalSql(
          app,
          `DELETE FROM collections WHERE id = '${collectionId}';
           DELETE FROM items WHERE id GLOB '${collectionId}-*';
           DELETE FROM tags WHERE normalized_name = '${noteTag}';`,
        )
      }
    },
  )

  collectionTest(
    'hides collections from signed-out visitors and omits membership from public item HTML',
    async ({ app, screen, ownedPaths, createCollection, addToCollection }) => {
      const name = `Private shelf ${randomUUID()}`
      const title = `Public evidence ${randomUUID()}`
      const path = await createCollection(name)
      const item = await publishNote({ app, screen }, title)
      ownedPaths.push(item)
      await addToCollection(item, name)

      const privateResponses = await Promise.all(
        ['/collections', path].map(async privatePath => {
          const response = await fetch(new URL(privatePath, app.baseUrl))
          return { html: await response.text(), status: response.status }
        }),
      )
      for (const response of privateResponses) {
        expect(response.status).toBe(404)
        expect(response.html).not.toContain(name)
      }
      const publicItem = await fetch(new URL(item, app.baseUrl))
      const html = await publicItem.text()
      expect(publicItem.status).toBe(200)
      expect(html).toContain(title)
      expect(html).not.toContain(name)
      expect(html).not.toContain(path)
    },
  )
})
