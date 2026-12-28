import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import { inboxWriterTest } from './support/inbox'
import { executeLocalSql } from './support/local-sql'

const INBOX_MEMORIES = '/inbox/memories'
const MEMORIES_PAGE = '/memories'

const test = inboxWriterTest.extend<{
  fixtures: {
    deleteMemory: (id: string) => Promise<void>
    label: (value: string) => string
    memory: (
      value: string,
      status?: 'published' | 'inbox',
    ) => Promise<{ id: string; text: string }>
  }
}>({
  fixtures: async ({ app }, use) => {
    const tag = `m228${randomUUID().replaceAll('-', '')}`
    const label = (value: string) => `${tag} ${value}`
    const sql = (statement: string) => executeLocalSql(app, statement)
    let time = Date.now()
    try {
      await use({
        deleteMemory: async id => {
          await sql(`DELETE FROM memory_evidence WHERE memory_id = '${id}'`)
          await sql(`DELETE FROM memories WHERE id = '${id}'`)
        },
        label,
        memory: async (value, requestedStatus) => {
          const status = requestedStatus ?? 'published'
          const id = `${tag}-${randomUUID()}`
          const text = label(value)
          time += 1
          await sql(`INSERT INTO memories
            (id, text, normalized_text, origin, status, created_at, updated_at, published_at)
            VALUES ('${id}', '${text}', '${text.toLowerCase()}', 'manual',
            '${status}', ${time}, ${time}, ${status === 'published' ? time : 'NULL'})`)
          return { id, text }
        },
      })
    } finally {
      await sql(`DELETE FROM memory_evidence WHERE memory_id GLOB '${tag}-*'
        OR memory_id IN (SELECT id FROM memories WHERE text GLOB '${tag} *')`)
      await sql(`DELETE FROM memories WHERE text GLOB '${tag} *'`)
    }
  },
})

describe('Memories page titles and keyboard focus (#228)', () => {
  test('reproduces #228: pending memories tab has distinct title and closing edit keeps focus on the row', {
    session: 'owner',
  }, async ({ app, browser, screen, fixtures }) => {
    const first = await fixtures.memory('First focus check')
    const second = await fixtures.memory('Second focus check')

    await app.open(INBOX_MEMORIES)
    await expect
      .poll(() => browser.evaluate(() => document.title))
      .toBe('Pending memories · Taste')

    await app.open(MEMORIES_PAGE)
    await waitForHydration(browser, 'main button')

    const list = screen.getByRole('list', 'Published memories')
    const row = (text: string) =>
      list.getByRole('listitem').filter({ has: screen.getByText(text) })

    await screen.getByRole('button', `Edit ${second.text}`).tap()
    await screen.getByRole('button', 'Cancel').tap()

    await expect(row(second.text)).toBeFocused()
    await browser.keyboard.press('Tab')
    await expect(
      screen.getByRole('button', `Edit ${second.text}`),
    ).toBeFocused()

    // Ensure first memory is still present and untouched
    await expect(row(first.text)).toBeVisible()
  })

  test('/inbox/memories has document title "Pending memories · Taste" and /memories keeps "Memories · Taste"', {
    session: 'owner',
  }, async ({ app, browser }) => {
    await app.open(INBOX_MEMORIES)
    await expect
      .poll(() => browser.evaluate(() => document.title))
      .toBe('Pending memories · Taste')

    await app.open(MEMORIES_PAGE)
    await expect
      .poll(() => browser.evaluate(() => document.title))
      .toBe('Memories · Taste')
  })

  test('saving or canceling an edit on /memories returns keyboard focus to that memory row so Tab continues from that item', {
    session: 'owner',
  }, async ({ app, browser, screen, fixtures }) => {
    await fixtures.memory('Earlier memory')
    const target = await fixtures.memory('Target memory')
    const updated = fixtures.label('Target memory updated')

    await app.open(MEMORIES_PAGE)
    await waitForHydration(browser, 'main button')

    const list = screen.getByRole('list', 'Published memories')
    const row = (text: string) =>
      list.getByRole('listitem').filter({ has: screen.getByText(text) })

    // Cancel edit returns focus to the edited row
    await screen.getByRole('button', `Edit ${target.text}`).tap()
    await screen.getByRole('button', 'Cancel').tap()
    await expect(row(target.text)).toBeFocused()
    await browser.keyboard.press('Tab')
    await expect(
      screen.getByRole('button', `Edit ${target.text}`),
    ).toBeFocused()

    // Save edit returns focus to the updated row
    await screen.getByRole('button', `Edit ${target.text}`).tap()
    const field = screen.getByRole('textbox', 'Memory')
    await field.fill(updated)
    await screen.getByRole('button', 'Save memory').tap()
    await field.waitFor({ state: 'hidden' })

    await expect(row(updated)).toBeFocused()
    await browser.keyboard.press('Tab')
    await expect(screen.getByRole('button', `Edit ${updated}`)).toBeFocused()
  })

  test('closing the "Add memory" form (save or cancel) restores focus to the "Add memory" button', {
    session: 'owner',
  }, async ({ app, browser, screen, fixtures }) => {
    const created = fixtures.label('Added via form')

    await app.open(MEMORIES_PAGE)
    await waitForHydration(browser, 'main button')

    const addButton = screen.getByRole('button', 'Add memory')

    // Cancel restores focus to Add memory button
    await addButton.tap()
    const field = screen.getByRole('textbox', 'Memory')
    await field.fill(fixtures.label('Draft to cancel'))
    await screen.getByRole('button', 'Cancel').tap()
    await field.waitFor({ state: 'hidden' })
    await expect(addButton).toBeFocused()

    // Save restores focus to Add memory button
    await addButton.tap()
    await field.fill(created)
    await screen.getByRole('button', 'Save memory').tap()
    await field.waitFor({ state: 'hidden' })

    await expect(addButton).toBeFocused()
  })

  test('if the edited memory disappears while open, focus falls back cleanly without breaking keyboard navigation', {
    session: 'owner',
  }, async ({ app, browser, screen, fixtures }) => {
    const remaining = await fixtures.memory('Remaining memory')
    const vanishing = await fixtures.memory('Vanishing memory')

    await browser.clock.install()
    await app.open(MEMORIES_PAGE)
    await waitForHydration(browser, 'main button')

    await screen.getByRole('button', `Edit ${vanishing.text}`).tap()
    const field = screen.getByRole('textbox', 'Memory')
    await expect(field).toBeVisible()

    // Delete the edited memory out from under the open form and trigger a reconnect refetch past staleTime.
    await fixtures.deleteMemory(vanishing.id)
    await browser.clock.fastForward(31_000)
    await browser.evaluate(() => {
      window.dispatchEvent(new Event('offline'))
      window.dispatchEvent(new Event('online'))
      return true
    })

    await field.waitFor({ state: 'hidden' })
    await expect(screen.getByRole('main')).toBeFocused()
    await browser.keyboard.press('Tab')
    await expect(screen.getByRole('button', 'Add memory')).toBeFocused()
    await expect(screen.getByText(remaining.text)).toBeVisible()
  })
})
