import { randomUUID } from 'node:crypto'
import { describe, test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { executeLocalSql } from './support/local-sql'

describe('routes covered by the type assertion refactor', () => {
  test('explains an unauthorized sign-in on the public gallery', async ({
    app,
    screen,
  }) => {
    await app.open('/?error=NOT_AUTHORIZED')

    await expect(screen.getByRole('alert')).toHaveText(
      'This Google account is not authorized to sign in. Only the owner of this site can.',
    )
  })

  test('appends the last page of a private collection', {
    session: 'owner',
  }, async ({ app, browser, screen }) => {
    const collectionId = `paging-${randomUUID()}`
    const items = Array.from({ length: 51 }, (_, index) => {
      const position = index + 1
      return `('${collectionId}-${position}', 'note', 'Verification page ${position}', 'Synthetic pagination note.', 'manual', 'published', ${position}, ${position}, ${position})`
    })

    try {
      await executeLocalSql(
        app,
        `
        INSERT INTO items (id, type, title, note, origin, status, created_at, updated_at, published_at)
        VALUES ${items.join(', ')};
        INSERT INTO collections (id, name, created_at)
        VALUES ('${collectionId}', 'Verification collection', 1);
        INSERT INTO collection_items (collection_id, item_id, added_at)
        SELECT '${collectionId}', id, published_at FROM items WHERE id GLOB '${collectionId}-*';
      `,
      )
      await app.open(`/collections/${collectionId}`)
      await expect
        .poll(() =>
          browser.evaluate(() => document.querySelectorAll('article').length),
        )
        .toBe(48)
      const showMore = screen.getByRole('button', 'Show more')

      await showMore.tap()

      await expect(
        screen.getByRole('link', 'Verification page 1', { exact: true }),
      ).toBeVisible()
      await expect(
        screen.getByRole('link', 'Verification page 51', { exact: true }),
      ).toBeVisible()
      await expect(showMore).toHaveCount(0)
    } finally {
      await executeLocalSql(
        app,
        `
        DELETE FROM collections WHERE id = '${collectionId}';
        DELETE FROM items WHERE id GLOB '${collectionId}-*';
      `,
      )
    }
  })
})
