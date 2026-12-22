import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'
import { callTool, mcpAccessToken } from './support/mcp'
import { ownedInboxWriterTest, waitForItemInteractivity } from './support/owned'
import { publishNote } from './support/publish-note'

const test = ownedInboxWriterTest.extend<{
  createCollection: (
    name: string,
    checkRequiredName?: boolean,
  ) => Promise<string>
  addToCollection: (path: string, name: string) => Promise<void>
  expectMembershipSaved: (name: string, member: boolean) => Promise<void>
}>({
  createCollection: async ({ app, browser, screen }, use) => {
    const paths = new Set<string>()
    const newButton = screen.getByRole('button', 'New collection')
    const newDialog = screen.getByRole('dialog', 'New collection')
    const submit = newDialog.getByRole('button', 'Create collection')
    try {
      await use(async (name, checkRequiredName) => {
        await app.open('/collections')
        await expect(async () => {
          if (!(await newDialog.isVisible())) {
            await newButton.tap()
          }
          await expect(newDialog).toBeVisible({ timeout: 1000 })
        }).toPass()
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
        paths.add(path)
        return path
      })
    } finally {
      const pathList = [...paths]
      const removeNext = async (index: number): Promise<void> => {
        const path = pathList[index]
        if (!path) {
          return
        }
        await browser.goto(new URL(path, app.baseUrl).href, {
          waitUntil: 'networkidle',
        })
        if (
          !(await screen.getByRole('heading', 'Page not found').isVisible())
        ) {
          const deleteButton = screen.getByRole('button', 'Delete collection')
          const confirmDelete = screen
            .getByRole('alertdialog')
            .getByRole('button', 'Delete collection')
          await expect(async () => {
            if (!(await confirmDelete.isVisible())) {
              await deleteButton.tap()
            }
            await expect(confirmDelete).toBeVisible({ timeout: 1000 })
          }).toPass()
          await confirmDelete.tap()
          await expect(
            screen.getByRole('heading', 'Collections', { exact: true }),
          ).toBeVisible()
        }
        await removeNext(index + 1)
      }
      await removeNext(0)
    }
  },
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
  // The chip changes while the write is still pending, and navigating then can
  // cancel it. The field stays read-only until the write settles, and a failed
  // write brings the old chip state back, so check the chip again afterwards.
  expectMembershipSaved: async ({ browser, screen }, use) => {
    await use(async (name, member) => {
      const chip = browser.locator(`[aria-label="Remove from ${name}"]`)
      await expect(chip).toHaveCount(member ? 1 : 0)
      await expect(screen.getByRole('combobox', 'Collections')).toBeEditable()
      await expect(chip).toHaveCount(member ? 1 : 0)
    })
  },
})

describe('private collections', { session: 'owner' }, () => {
  test('requires a name, persists edits, and preserves tagged items on deletion', async ({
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

    await browser.goto(new URL(path, app.baseUrl).href, {
      waitUntil: 'networkidle',
    })
    const editButton = screen.getByRole('button', 'Edit collection')
    const edit = screen.getByRole('dialog', 'Edit collection')
    await expect(async () => {
      if (!(await edit.isVisible())) {
        await editButton.tap()
      }
      await expect(edit).toBeVisible({ timeout: 1000 })
    }).toPass()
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
    const deleteButton = screen.getByRole('button', 'Delete collection')
    const confirmDelete = screen
      .getByRole('alertdialog')
      .getByRole('button', 'Delete collection')
    await expect(async () => {
      if (!(await confirmDelete.isVisible())) {
        await deleteButton.tap()
      }
      await expect(confirmDelete).toBeVisible({ timeout: 1000 })
    }).toPass()
    await confirmDelete.tap()
    await expect(
      screen.getByRole('heading', 'Collections', { exact: true }),
    ).toBeVisible()
    await expect(screen.getByRole('heading', renamed)).toHaveCount(0)

    await app.open(item)
    await expect(screen.getByRole('list', 'Tags').getByText(tag)).toBeVisible()
  })

  test('persists an inbox item in two collections and removes memberships independently', async ({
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
    const saved = await callTool(app, token, 'save_item', {
      description: 'Synthetic inbox item for private collection verification.',
      note: title,
      title,
      type: 'note',
    })
    const { item } = z
      .object({ item: z.object({ id: z.string() }) })
      .parse(JSON.parse(saved.body.result?.content[0]?.text ?? 'null'))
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
    await browser.goto(new URL(path, app.baseUrl).href, {
      waitUntil: 'networkidle',
    })
    await waitForItemInteractivity(browser)
    await screen.getByRole('button', 'Discard item').tap()
    await screen
      .getByRole('alertdialog')
      .getByRole('button', 'Discard', { exact: true })
      .tap()
    await expect(
      screen.getByRole('heading', 'Taste', { exact: true }),
    ).toBeVisible()
    ownedPaths.splice(ownedPaths.indexOf(path), 1)

    await app.open(secondPath)
    await expect(
      screen.getByText('0 items · Private, only you can see this'),
    ).toBeVisible()
  })

  test('shows fallback cover, sorts by added time and title, and keeps type and text filters active together on reload', async ({
    app,
    browser,
    screen,
    ownedPaths,
    createCollection,
    addToCollection,
  }) => {
    const name = `Filter shelf ${randomUUID()}`
    const alphaTitle = `Alpha evidence ${randomUUID()}`
    const zetaTitle = `Zeta evidence ${randomUUID()}`
    const untitledNote = `Untitled evidence ${randomUUID()}`
    const noteTag = `filter-${randomUUID()}`
    const path = await createCollection(name)
    const token = await mcpAccessToken({ app, browser, screen })
    const itemIdSchema = z.object({ item: z.object({ id: z.string() }) })
    const saveTitled = async (title: string) => {
      const saved = await callTool(app, token, 'save_item', {
        description: 'Synthetic titled note for collection sorting.',
        note: title,
        title,
        type: 'note',
      })
      const { item } = itemIdSchema.parse(
        JSON.parse(saved.body.result?.content[0]?.text ?? 'null'),
      )
      const itemPath = `/items/${item.id}`
      ownedPaths.push(itemPath)
      return itemPath
    }
    const alphaItem = await saveTitled(alphaTitle)
    const zetaItem = await saveTitled(zetaTitle)
    const untitledItem = await publishNote({ app, screen }, untitledNote, {
      tags: [noteTag],
    })
    ownedPaths.push(untitledItem)
    await addToCollection(alphaItem, name)
    await addToCollection(zetaItem, name)
    await addToCollection(untitledItem, name)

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

    await browser.goto(new URL(path, app.baseUrl).href, {
      waitUntil: 'networkidle',
    })
    await expect.poll(visibleHrefs).toEqual([untitledItem, zetaItem, alphaItem])

    await screen
      .getByRole('combobox', 'Sort by')
      .selectOption({ label: 'Oldest added' })
    await expect.poll(visibleHrefs).toEqual([alphaItem, zetaItem, untitledItem])

    await screen
      .getByRole('combobox', 'Sort by')
      .selectOption({ label: 'Title A–Z' })
    await expect.poll(visibleHrefs).toEqual([alphaItem, zetaItem, untitledItem])

    await screen
      .getByRole('combobox', 'Sort by')
      .selectOption({ label: 'Title Z–A' })
    await expect.poll(visibleHrefs).toEqual([zetaItem, alphaItem, untitledItem])

    await screen
      .getByRole('combobox', 'Tags (match all selected)')
      .fill(noteTag)
    await screen.getByRole('option', noteTag).tap()
    await expect.poll(visibleHrefs).toEqual([untitledItem])

    await browser.goto(new URL(path, app.baseUrl).href, {
      waitUntil: 'networkidle',
    })
    await expect(screen.getByRole('link', alphaTitle)).toBeVisible()

    await screen.getByRole('combobox', 'Type').selectOption({ label: 'Link' })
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
  })

  test('hides the index and detail from signed-out visitors and omits membership from public item HTML', async ({
    app,
    screen,
    ownedPaths,
    createCollection,
    addToCollection,
  }) => {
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
  })
})
