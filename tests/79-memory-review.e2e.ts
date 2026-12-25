import { randomUUID } from 'node:crypto'
import type { WebApp } from '@e2e-dev/web'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import { inboxLinkWithCount, readInboxCount } from './support/inbox'
import { executeLocalSql } from './support/local-sql'
import { ownedInboxCountTest } from './support/owned'
import { publishImage } from './support/publish-image'

const owner = { session: 'owner' } as const
const memoryTab = '/inbox/memories'
const memoriesPage = '/memories'
const pendingTab = /^Memories, \d+ waiting$/u
const inboxLink = /^Inbox/u

type ReviewAction = 'Publish' | 'Discard' | 'Delete'

const test = ownedInboxCountTest.extend<{
  fixtures: {
    item: (label: string, status?: 'published' | 'inbox') => Promise<string>
    memory: (
      label: string,
      status?: 'published' | 'inbox',
      evidence?: string,
    ) => Promise<string>
    label: (label: string) => string
    tag: string
  }
}>({
  fixtures: async ({ app }, use) => {
    const tag = `review${randomUUID().replaceAll('-', '')}`
    const label = (value: string) => `${tag} ${value}`
    const sql = (statement: string) => executeLocalSql(app, statement)
    let time = Date.now()
    try {
      await use({
        tag,
        label,
        item: async (name, status = 'published') => {
          const id = `${tag}-${randomUUID()}`
          time += 1
          await sql(`INSERT INTO items
            (id, type, title, note, origin, status, created_at, updated_at, published_at)
            VALUES ('${id}', 'note', '${label(name)}', 'Synthetic evidence',
            'agent', '${status}', ${time}, ${time}, ${status === 'published' ? time : 'NULL'})`)
          return id
        },
        memory: async (name, requestedStatus, evidence) => {
          const status = requestedStatus ?? 'inbox'
          const id = `${tag}-${randomUUID()}`
          const text = label(name)
          time += 1
          await sql(`INSERT INTO memories
            (id, text, normalized_text, origin, status, created_at, updated_at, published_at)
            VALUES ('${id}', '${text}', '${text.toLowerCase()}', 'agent',
            '${status}', ${time}, ${time}, ${status === 'published' ? time : 'NULL'})`)
          if (evidence) {
            await sql(
              `INSERT INTO memory_evidence VALUES ('${id}', '${evidence}', 0)`,
            )
          }
          return text
        },
      })
    } finally {
      await sql(`DELETE FROM memory_evidence WHERE memory_id GLOB '${tag}-*'
        OR memory_id IN (SELECT id FROM memories WHERE text GLOB '${tag} *')`)
      await sql(`DELETE FROM memories WHERE text GLOB '${tag} *'`)
      await sql(`DELETE FROM memory_discards WHERE text GLOB '${tag} *'`)
      await sql(`DELETE FROM items WHERE id GLOB '${tag}-*'`)
    }
  },
})

function memoryDiscards(app: WebApp, tag: string) {
  return executeLocalSql(
    app,
    `SELECT text FROM memory_discards WHERE text GLOB '${tag} *' ORDER BY text`,
  )
}

test(
  'Pending agent memories show in an Inbox "Memories" tab with Publish, Discard and Delete (single and bulk).',
  owner,
  async ({ app, browser, screen, fixtures }) => {
    const actions = ['Publish', 'Discard', 'Delete'] as const
    const suffixes = ['one', 'two', 'three']
    const proposals = actions.flatMap(action =>
      suffixes.map(suffix => `${action} ${suffix}`),
    )
    await Promise.all(proposals.map(name => fixtures.memory(name)))
    await app.open('/inbox')
    await waitForHydration(browser, 'nav a[href="/inbox/memories"]')
    await screen
      .getByRole('navigation', 'Inbox views')
      .getByRole('link', pendingTab)
      .tap()
    const list = screen.getByRole('list', 'Inbox memories')
    await expect(list.getByText('Proposed by an agent').first()).toBeVisible()

    const confirm = async (
      action: Exclude<ReviewAction, 'Publish'>,
      isBulk: boolean,
    ) => {
      const dialog = screen.getByRole(
        'alertdialog',
        `${action} ${isBulk ? '2 memories' : '1 memory'}?`,
      )
      await expect(dialog).toBeVisible()
      if (action === 'Discard') {
        await expect(dialog).toContainText(
          isBulk
            ? "agents won't propose them again"
            : "agents won't propose it again",
        )
      }
      await dialog
        .getByRole(
          'button',
          action === 'Delete' ? 'Delete permanently' : 'Discard',
        )
        .tap()
    }
    const single = async (action: ReviewAction) => {
      const text = fixtures.label(`${action} one`)
      await list
        .getByRole('listitem')
        .filter({ has: screen.getByText(text) })
        .getByRole('button', action)
        .tap()
      if (action !== 'Publish') {
        await confirm(action, false)
      }
      await expect(list.getByText(text)).toHaveCount(0)
    }
    const bulk = async (action: ReviewAction) => {
      const first = fixtures.label(`${action} two`)
      const second = fixtures.label(`${action} three`)
      await list.getByRole('checkbox', `Select ${first}`).tap()
      await list.getByRole('checkbox', `Select ${second}`).tap()
      await screen.getByRole('button', `${action} selected`).tap()
      if (action !== 'Publish') {
        await confirm(action, true)
      }
      await expect(
        list.getByText(first).or(list.getByText(second)),
      ).toHaveCount(0)
    }
    await single('Publish')
    await single('Discard')
    await single('Delete')
    await browser.setViewport({ width: 390, height: 844 })
    await bulk('Publish')
    await bulk('Discard')
    await bulk('Delete')

    await app.open(memoryTab)
    await Promise.all(
      proposals.map(name =>
        expect(list.getByText(fixtures.label(name))).toHaveCount(0),
      ),
    )
    await app.open(memoriesPage)
    const published = screen.getByRole('list', 'Published memories')
    await Promise.all(
      proposals.map(name => {
        const entry = published.getByText(fixtures.label(name))
        return name.startsWith('Publish ')
          ? expect(entry).toBeVisible()
          : expect(entry).toHaveCount(0)
      }),
    )
    expect(await memoryDiscards(app, fixtures.tag)).toEqual(
      ['one', 'three', 'two'].map(suffix => ({
        text: fixtures.label(`Discard ${suffix}`),
      })),
    )
  },
)

test(
  'The header inbox count includes pending memories.',
  owner,
  async ({ app, browser, screen, fixtures }) => {
    await app.open('/inbox')
    const initial = await readInboxCount(screen)
    await fixtures.item('Pending item', 'inbox')
    await fixtures.memory('Pending memory')
    await app.open('/inbox')
    await expect(inboxLinkWithCount(screen, initial + 2)).toBeVisible()
    const tab = screen
      .getByRole('navigation', 'Inbox views')
      .getByRole('link', pendingTab)
    await waitForHydration(browser, 'nav a[href="/inbox/memories"]')
    await tab.tap()
    const row = screen
      .getByRole('listitem')
      .filter({ has: screen.getByText(fixtures.label('Pending memory')) })
    await row.getByRole('button', 'Publish').tap()
    await expect(inboxLinkWithCount(screen, initial + 1)).toBeVisible()
    await app.open('/inbox')
    await expect(inboxLinkWithCount(screen, initial + 1)).toBeVisible()
    await expect(
      screen.getByRole('link', fixtures.label('Pending item')),
    ).toBeVisible()
  },
)

test(
  'Editing a pending memory saves its text and evidence without publishing it or changing the inbox counts.',
  owner,
  async ({ app, browser, screen, fixtures }) => {
    const originalEvidence = fixtures.label('Original evidence')
    const updatedEvidence = fixtures.label('Updated evidence')
    const originalItem = await fixtures.item('Original evidence')
    await fixtures.item('Updated evidence')
    const original = await fixtures.memory(
      'Original proposal',
      'inbox',
      originalItem,
    )
    const updated = fixtures.label('Corrected proposal')

    await app.open(memoryTab)
    const headerCount = await readInboxCount(screen)
    const views = screen.getByRole('navigation', 'Inbox views')
    const memoryCount = await views
      .getByRole('link', pendingTab)
      .getAttribute('aria-label')
    const list = screen.getByRole('list', 'Inbox memories')
    const row = (text: string) =>
      list.getByRole('listitem').filter({ has: screen.getByText(text) })
    const field = list.getByRole('textbox', 'Memory')

    await waitForHydration(browser, '[aria-label="Inbox memories"] button')
    await row(original).getByRole('button', 'Edit', { exact: true }).tap()
    await expect(field).toHaveValue(original)
    await field.fill(updated)
    await list.getByRole('button', `Remove ${originalEvidence}`).tap()
    await list
      .getByRole('combobox', 'Evidence (optional)')
      .fill(updatedEvidence)
    await screen.getByRole('option', updatedEvidence, { exact: true }).tap()
    await list.getByRole('button', 'Save memory').tap()
    await field.waitFor({ state: 'hidden' })

    await app.open(memoryTab)
    const corrected = row(updated)
    await expect(corrected.getByRole('link', updatedEvidence)).toBeVisible()
    await expect(corrected.getByRole('link', originalEvidence)).toHaveCount(0)
    await expect(row(original)).toHaveCount(0)
    await expect(inboxLinkWithCount(screen, headerCount)).toBeVisible()
    await expect(views.getByRole('link', pendingTab)).toHaveAccessibleName(
      memoryCount ?? '',
    )

    await waitForHydration(browser, '[aria-label="Inbox memories"] button')
    await corrected.getByRole('button', 'Publish', { exact: true }).tap()
    await expect(corrected).toHaveCount(0)
    await app.open(memoriesPage)
    const published = screen.getByRole('list', 'Published memories')
    const entry = published
      .getByRole('listitem')
      .filter({ has: screen.getByText(updated) })
    await expect(entry.getByRole('link', updatedEvidence)).toBeVisible()
    await expect(published.getByText(original)).toHaveCount(0)
  },
)

test(
  'A Memories page, linked from the header, is where the owner adds, edits and deletes published memories; manual memories are published immediately. Settings has no memories section.',
  owner,
  async ({ app, browser, screen, fixtures }) => {
    await Promise.all(
      Array.from({ length: 49 }, (_, index) =>
        fixtures.item(`Study ${index + 1}`),
      ),
    )
    await fixtures.item('Unrelated')
    const text = fixtures.label('Quiet systems and warm surfaces')
    const edited = fixtures.label('Quiet systems and soft lettering')
    const older = fixtures.label('Study 1')
    const newer = fixtures.label('Study 49')
    await browser.setViewport({ width: 390, height: 844 })
    await app.open('/inbox')
    const banner = screen.getByRole('banner')
    const memories = banner.getByRole('link', 'Memories')
    await expect(memories).toHaveAttribute('href', memoriesPage)
    await expect(banner.getByRole('link', inboxLink)).toBeVisible()
    await expect(banner.getByRole('link', 'Collections')).toBeVisible()
    await waitForHydration(browser, 'header a[href="/memories"]')
    await memories.tap()
    await expect(browser).toHaveURL(memoriesPage)

    const profile = screen.getByRole('main')
    const published = profile.getByRole('list', 'Published memories')
    const field = profile.getByRole('textbox', 'Memory')
    const picker = profile.getByRole('combobox', 'Evidence (optional)')
    const save = profile.getByRole('button', 'Save memory')
    const option = (name: string) =>
      screen.getByRole('option', name, { exact: true })

    await profile.getByRole('button', 'Add memory').tap()
    await field.fill(text)
    await picker.tap()
    const unrelated = option(fixtures.label('Unrelated'))
    await expect(unrelated).toBeVisible()
    await screen.getByPlaceholder('Find an item').fill(`${fixtures.tag} Study`)
    await expect(unrelated).toHaveCount(0)
    await expect(option(newer)).toBeVisible()
    await expect(option(older)).toHaveCount(0)
    await option('Show more').tap()
    await option(older).tap()
    await save.tap()
    await expect(published.getByText(text)).toBeVisible()
    await expect(published.getByRole('link', older)).toBeVisible()
    expect(
      await executeLocalSql(
        app,
        `SELECT origin, status FROM memories
      WHERE text = '${text}'`,
      ),
    ).toEqual([{ origin: 'manual', status: 'published' }])

    await profile.getByRole('button', 'Add memory').tap()
    await field.fill(text)
    await save.tap()
    await expect(
      profile.getByText('This memory is already in the taste profile.'),
    ).toBeVisible()
    await banner.getByRole('link', 'Collections').tap()
    await expect(
      screen.getByRole('alertdialog', 'Discard changes?'),
    ).toBeVisible()
    await screen.getByRole('button', 'Keep editing').tap()
    await expect(field).toHaveValue(text)
    await profile.getByRole('button', 'Cancel').tap()

    await profile.getByRole('button', `Edit ${text}`).tap()
    await expect(profile.getByRole('button', `Remove ${older}`)).toBeVisible()
    await field.fill(edited)
    await profile.getByRole('button', `Remove ${older}`).tap()
    await picker.fill(newer)
    await option(newer).tap()
    await save.tap()
    await field.waitFor({ state: 'hidden' })
    await app.open(memoriesPage)
    await expect(published.getByText(edited)).toBeVisible()
    await expect(published.getByRole('link', newer)).toBeVisible()
    await expect(published.getByRole('link', older)).toHaveCount(0)

    await waitForHydration(browser, '[aria-label="Published memories"] button')
    await profile.getByRole('button', `Delete ${edited}`).tap()
    await screen
      .getByRole('alertdialog', 'Delete this memory?')
      .getByRole('button', 'Delete')
      .tap()
    await expect(published.getByText(edited)).toHaveCount(0)
    await app.open(memoriesPage)
    await expect(published.getByText(edited)).toHaveCount(0)

    await waitForHydration(browser, 'a[href="/settings"]')
    await banner.getByRole('link', 'Settings').tap()
    const settings = screen.getByRole('dialog', 'Settings')
    await expect(settings.getByRole('heading', 'Account')).toBeVisible()
    await expect(settings.getByRole('heading', 'Taste profile')).toHaveCount(0)
    await expect(settings.getByRole('button', 'Add memory')).toHaveCount(0)
    await settings.getByRole('button', 'Close').tap()
    await expect(profile.getByRole('heading', 'Memories')).toBeVisible()

    await app.open('/settings')
    await expect(screen.getByRole('heading', 'Account')).toBeVisible()
    await expect(screen.getByRole('heading', 'Taste profile')).toHaveCount(0)
    await expect(screen.getByRole('button', 'Add memory')).toHaveCount(0)
  },
)

test(
  'Evidence items show as thumbnails and open their item.',
  owner,
  async ({ app, browser, screen, ownedPaths, fixtures }) => {
    const image = fixtures.label('Evidence image')
    const path = await publishImage({ app, browser, screen }, image, {
      width: 320,
      height: 320,
    })
    ownedPaths.push(path)
    const id = path.slice('/items/'.length)
    const pending = await fixtures.memory('Pending with evidence', 'inbox', id)
    const published = await fixtures.memory(
      'Published with evidence',
      'published',
      id,
    )

    await app.open(memoryTab)
    await waitForHydration(browser, '[aria-label="Evidence"] a')
    const row = (text: string) =>
      screen.getByRole('listitem').filter({ has: screen.getByText(text) })
    const thumbnail = row(pending)
      .getByRole('list', 'Evidence')
      .getByRole('link', image)
    await expect(thumbnail).toBeVisible()
    await expect(
      browser.locator(`[aria-label="Evidence"] a[href="${path}"] img`),
    ).toBeVisible()
    await thumbnail.tap()
    const drawer = screen.getByRole('dialog', image)
    await expect(drawer.getByRole('img', image)).toBeVisible()
    await drawer.getByRole('button', 'Close').tap()
    await expect(row(pending)).toBeVisible()

    await app.open(memoriesPage)
    await waitForHydration(browser, '[aria-label="Evidence"] a')
    const publishedEvidence = row(published)
      .getByRole('list', 'Evidence')
      .getByRole('link', image)
    await expect(publishedEvidence).toBeVisible()
    await expect(
      browser.locator(`[aria-label="Evidence"] a[href="${path}"] img`),
    ).toBeVisible()
    await screen.getByRole('button', 'Add memory').tap()
    const field = screen.getByRole('textbox', 'Memory')
    const draft = fixtures.label('Draft kept under item')
    await field.fill(draft)
    await publishedEvidence.tap()
    await expect(browser).toHaveURL(path)
    await expect(drawer.getByRole('img', image)).toBeVisible()
    await drawer.getByRole('button', 'Close').tap()
    await expect(browser).toHaveURL(memoriesPage)
    await expect(publishedEvidence).toBeVisible()
    await expect(field).toHaveValue(draft)
    await screen.getByRole('button', 'Cancel').tap()
  },
)

test('Only the signed-in owner sees any of this.', async ({
  app,
  screen,
  fixtures,
}) => {
  const pending = await fixtures.memory('Private pending study')
  const published = await fixtures.memory(
    'Private published study',
    'published',
  )
  const expectPrivateRoute = async (route: string) => {
    await app.open(route)
    await expect(screen.getByRole('heading', 'Page not found')).toBeVisible()
    await expect(
      screen.getByText(pending).or(screen.getByText(published)),
    ).toHaveCount(0)
    const response = await fetch(new URL(route, app.baseUrl))
    expect(response.status).toBe(404)
    const html = await response.text()
    expect(html).not.toContain(pending)
    expect(html).not.toContain(published)
  }
  await expectPrivateRoute(memoryTab)
  await expectPrivateRoute(memoriesPage)
  await expectPrivateRoute('/settings')
  await app.open('/?settings=true')
  await expect(screen.getByRole('link', 'Settings')).toHaveCount(0)
  await expect(screen.getByRole('link', inboxLink)).toHaveCount(0)
  await expect(
    screen.getByRole('banner').getByRole('link', 'Memories'),
  ).toHaveCount(0)
  await expect(screen.getByRole('dialog', 'Settings')).toHaveCount(0)
  await expect(screen.getByRole('heading', 'Taste profile')).toHaveCount(0)
  await expect(
    screen.getByText(pending).or(screen.getByText(published)),
  ).toHaveCount(0)
})
