import { randomUUID } from 'node:crypto'
import { describe, test } from '@e2e-dev/web'
import type { Screen } from 'e2e'
import { expect } from 'e2e'
import { waitForEditForm, waitForHydration } from './support/hydration'
import { executeLocalSql } from './support/local-sql'
import { ownedTest, waitForItemInteractivity } from './support/owned'
import { seedItems } from './support/seed-items'

const filterName = 'Tags (match all selected)'

const tagsField = (screen: Screen) =>
  screen.getByRole('combobox', 'Tags', { exact: true })

const expectNamedWhileOpen = async (screen: Screen, name: string) => {
  const input = screen.getByRole('combobox', name, { exact: true })
  const list = screen.getByRole('listbox', name, { exact: true })
  await expect(input).toHaveAttribute('aria-expanded', 'true')
  await expect(input).toHaveAccessibleName(name)
  await expect(list).toBeVisible()
  await expect(list).toHaveAccessibleName(name)
}

const taggedItemTest = ownedTest.extend<{ existingTag: string }>({
  existingTag: async ({ app, ownedPaths }, use) => {
    const id = randomUUID()
    const tag = `picker-${id}`
    ownedPaths.push(`/items/${id}`)
    await seedItems(app, [{ id, note: 'Existing tag fixture' }])
    await executeLocalSql(
      app,
      `INSERT INTO tags (name, normalized_name) VALUES ('${tag}', '${tag}');
       INSERT INTO item_tags (item_id, tag_id)
       SELECT '${id}', id FROM tags WHERE normalized_name = '${tag}';`,
    )
    try {
      await use(tag)
    } finally {
      await executeLocalSql(
        app,
        `DELETE FROM item_tags WHERE item_id = '${id}';
         DELETE FROM tags WHERE normalized_name = '${tag}';`,
      )
    }
  },
})

describe('Searchable picker names', { session: 'owner' }, () => {
  test('keeps the Tags combobox and listbox named in the add form', async ({
    app,
    screen,
  }) => {
    await app.open('/?add=true')
    await screen.getByRole('button', 'Note', { exact: true }).tap()

    await tagsField(screen).fill('add-picker-option')

    await expectNamedWhileOpen(screen, 'Tags')
  })

  ownedTest(
    'keeps the Tags combobox and listbox named in the edit form',
    async ({ app, browser, ownedPaths, screen }) => {
      const id = randomUUID()
      const path = `/items/${id}`
      ownedPaths.push(path)
      await seedItems(app, [{ id, note: 'Edit picker fixture' }])
      await app.open(path)
      await waitForItemInteractivity(browser)
      await screen.getByRole('button', 'Edit item').tap()
      await waitForEditForm(screen)

      await tagsField(screen).fill('edit-picker-option')

      await expectNamedWhileOpen(screen, 'Tags')
    },
  )

  ownedTest(
    'keeps the Evidence combobox and listbox named',
    async ({ app, browser, ownedPaths, screen }) => {
      const id = randomUUID()
      const title = 'Evidence picker fixture'
      ownedPaths.push(`/items/${id}`)
      await seedItems(app, [{ id, note: title, title }])
      await app.open('/memories')
      await waitForHydration(browser, 'main button')
      await screen.getByRole('button', 'Add memory').tap()

      await screen.getByRole('combobox', 'Evidence (optional)').fill(title)
      await screen.getByRole('option', title, { exact: true }).waitFor()

      await expectNamedWhileOpen(screen, 'Evidence (optional)')
    },
  )

  ownedTest(
    'keeps the Collections combobox and listbox named',
    async ({ app, ownedPaths, screen }) => {
      const id = randomUUID()
      const path = `/items/${id}`
      const name = 'Collections picker fixture'
      ownedPaths.push(path)
      await seedItems(app, [{ id, note: 'Collections item fixture' }])
      await executeLocalSql(
        app,
        `INSERT INTO collections (id, name, created_at)
         VALUES ('${id}', '${name}', ${Date.now()});`,
      )
      try {
        await app.open(path)
        const field = screen.getByRole('combobox', 'Collections')
        await expect(field).toBeEditable()

        await field.fill(name)
        await screen.getByRole('option', name, { exact: true }).waitFor()

        await expectNamedWhileOpen(screen, 'Collections')
      } finally {
        await executeLocalSql(
          app,
          `DELETE FROM collections WHERE id = '${id}';`,
        )
      }
    },
  )

  taggedItemTest(
    'keeps the gallery Tags combobox and listbox named',
    async ({ app, browser, existingTag, screen }) => {
      await app.open('/')
      await waitForHydration(browser, '#gallery-tags')

      await screen.getByRole('combobox', filterName).fill(existingTag)
      await screen.getByRole('option', existingTag, { exact: true }).waitFor()

      await expectNamedWhileOpen(screen, filterName)
    },
  )

  taggedItemTest(
    'selects and creates Tags with the keyboard and removes the selected chip',
    async ({ app, existingTag, screen }) => {
      await app.open('/?add=true')
      await screen.getByRole('button', 'Note', { exact: true }).tap()
      await screen.getByRole('textbox', 'Note').fill('Keyboard picker fixture')
      const tags = tagsField(screen)
      const existingChip = screen.getByRole('button', `Remove ${existingTag}`)
      const newTag = 'keyboard-created-tag'

      await tags.fill(existingTag)
      await screen.getByRole('option', existingTag, { exact: true }).waitFor()
      await tags.press('ArrowDown')
      await tags.press('Enter')
      await existingChip.waitFor()
      await tags.fill(newTag)
      await screen.getByRole('option', `Create “${newTag}”`).waitFor()
      await tags.press('Enter')
      await existingChip.tap()

      await expect(screen.getByRole('button', `Remove ${newTag}`)).toBeVisible()
      await expect(existingChip).toHaveCount(0)
      await expect(screen.getByRole('dialog', 'Add item')).toBeVisible()
    },
  )

  test('shows form validation and keeps the selected tag after a rejected submit', async ({
    app,
    screen,
  }) => {
    await app.open('/?add=true')
    await screen.getByRole('button', 'Note', { exact: true }).tap()
    const tag = 'validation-picker-tag'
    const tags = tagsField(screen)
    await tags.fill(tag)
    await tags.press('Enter')
    const chip = screen.getByRole('button', `Remove ${tag}`)
    await chip.waitFor()

    await screen.getByRole('button', 'Publish item').tap()

    await expect(screen.getByText('Write a note first.')).toBeVisible()
    await expect(screen.getByRole('textbox', 'Note')).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    await expect(chip).toBeVisible()
  })
})
