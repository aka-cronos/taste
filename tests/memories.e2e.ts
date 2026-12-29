import { randomUUID } from 'node:crypto'
import type { WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'
import { waitForHydration } from './support/hydration'
import { executeLocalSql } from './support/local-sql'
import { callTool, mcpAccessToken, toolData } from './support/mcp'
import { deleteItemFromPage, idOf, ownedInboxWriterTest } from './support/owned'
import { publishImage } from './support/publish-image'
import type { SeedItem } from './support/seed-items'
import { seedItems } from './support/seed-items'

const MEMORY_TAB = '/inbox/memories'
const MEMORIES_PAGE = '/memories'
const PENDING_TAB = /^Memories, \d+ waiting$/u
const INBOX_LINK = /^Inbox/u

type ReviewAction = 'Publish' | 'Discard' | 'Delete'

const profileMemorySchema = z.strictObject({
  createdAt: z.number(),
  evidence: z.array(z.string()),
  id: z.string(),
  text: z.string(),
})
const memorySchema = profileMemorySchema.extend({
  origin: z.enum(['agent', 'manual']),
  publishedAt: z.number().nullable(),
  status: z.enum(['inbox', 'published']),
  updatedAt: z.number(),
})
const profileSchema = z.strictObject({
  memories: z.array(profileMemorySchema),
  notMyTaste: z.array(z.string()).max(20),
})

const test = ownedInboxWriterTest.extend<{
  fixtures: {
    item: (
      label: string,
      options?: Pick<SeedItem, 'at' | 'status'>,
    ) => Promise<string>
    label: (label: string) => string
    memory: (
      label: string,
      status?: 'published' | 'inbox',
      evidence?: string,
    ) => Promise<string>
    tag: string
  }
}>({
  fixtures: async ({ app }, use) => {
    const tag = `mem${randomUUID().replaceAll('-', '')}`
    const label = (value: string) => `${tag} ${value}`
    const sql = (statement: string) => executeLocalSql(app, statement)
    // Historic timestamps keep bulk synthetic evidence behind real items on `/`
    // so parallel workers publishing through the UI stay on page 1.
    let time = 1000
    try {
      await use({
        item: async (name, options) => {
          const id = `${tag}-${randomUUID()}`
          time += 1
          await seedItems(app, [
            {
              at: time,
              id,
              note: 'Synthetic evidence',
              origin: 'agent',
              title: label(name),
              ...options,
            },
          ])
          return id
        },
        label,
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
        tag,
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

describe('Memories review, management, and MCP profile', () => {
  test('Inbox Memories tab supports single and bulk Publish, Discard, Delete, and inline Edit without publishing', {
    session: 'owner',
  }, async ({ app, browser, screen, fixtures }) => {
    const actions = ['Publish', 'Discard', 'Delete'] as const
    const suffixes = ['one', 'two', 'three']
    const proposals = actions.flatMap(action =>
      suffixes.map(suffix => `${action} ${suffix}`),
    )
    await Promise.all(proposals.map(name => fixtures.memory(name)))

    const origEv = fixtures.label('Original evidence')
    const updEv = fixtures.label('Updated evidence')
    const origItem = await fixtures.item('Original evidence')
    await fixtures.item('Updated evidence')
    const origMem = await fixtures.memory(
      'Original proposal',
      'inbox',
      origItem,
    )
    const updMem = fixtures.label('Corrected proposal')

    await app.open('/inbox')
    await waitForHydration(browser, 'nav a[href="/inbox/memories"]')
    await screen
      .getByRole('navigation', 'Inbox views')
      .getByRole('link', PENDING_TAB)
      .tap()
    const list = screen.getByRole('list', 'Inbox memories')
    await expect(list.getByText('Proposed by an agent').first()).toBeVisible()

    // Inline edit keeps the memory in inbox and updates evidence.
    const row = (text: string) =>
      list.getByRole('listitem').filter({ has: screen.getByText(text) })
    await row(origMem).getByRole('button', 'Edit', { exact: true }).tap()
    const field = list.getByRole('textbox', 'Memory')
    await expect(field).toHaveValue(origMem)
    await field.fill(updMem)
    await list.getByRole('button', `Remove ${origEv}`).tap()
    await list.getByRole('combobox', 'Evidence (optional)').fill(updEv)
    await screen.getByRole('option', updEv, { exact: true }).tap()
    await list.getByRole('button', 'Save memory').tap()
    await field.waitFor({ state: 'hidden' })
    await expect(row(updMem).getByRole('link', updEv)).toBeVisible()
    await row(updMem).getByRole('button', 'Publish', { exact: true }).tap()
    await expect(row(updMem)).toHaveCount(0)

    const confirm = async (
      action: Exclude<ReviewAction, 'Publish'>,
      isBulk: boolean,
    ) => {
      const dialog = screen.getByRole(
        'alertdialog',
        `${action} ${isBulk ? '2 memories' : '1 memory'}?`,
      )
      await expect(dialog).toBeVisible()
      await dialog
        .getByRole(
          'button',
          action === 'Delete' ? 'Delete permanently' : 'Discard',
        )
        .tap()
    }
    for (const action of actions) {
      const text = fixtures.label(`${action} one`)
      // biome-ignore lint/performance/noAwaitInLoops: sequential UI review actions
      await row(text).getByRole('button', action).tap()
      if (action !== 'Publish') {
        await confirm(action, false)
      }
      await expect(list.getByText(text)).toHaveCount(0)
    }
    await browser.setViewport({ height: 844, width: 390 })
    for (const action of actions) {
      const first = fixtures.label(`${action} two`)
      const second = fixtures.label(`${action} three`)
      // biome-ignore lint/performance/noAwaitInLoops: sequential bulk actions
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

    await app.open(MEMORIES_PAGE)
    const published = screen.getByRole('list', 'Published memories')
    await expect(
      published
        .getByRole('listitem')
        .filter({ has: screen.getByText(updMem) })
        .getByRole('link', updEv),
    ).toBeVisible()
    for (const name of proposals) {
      const entry = published.getByText(fixtures.label(name))
      if (name.startsWith('Publish ')) {
        // biome-ignore lint/performance/noAwaitInLoops: verify each memory state
        await expect(entry).toBeVisible()
      } else {
        await expect(entry).toHaveCount(0)
      }
    }
    expect(await memoryDiscards(app, fixtures.tag)).toEqual(
      ['one', 'three', 'two'].map(suffix => ({
        text: fixtures.label(`Discard ${suffix}`),
      })),
    )
  })

  test('Memories page adds with paginated evidence search, guards unsaved drafts, edits, deletes, and opens evidence drawers', {
    session: 'owner',
  }, async ({ app, browser, screen, ownedPaths, fixtures }) => {
    await Promise.all(
      Array.from({ length: 49 }, (_, index) =>
        fixtures.item(`Study ${index + 1}`),
      ),
    )
    // Recent, so the picker's first page shows it however full the gallery is.
    await fixtures.item('Unrelated', { at: Date.now() })
    const imageLabel = fixtures.label('Evidence image')
    const imagePath = await publishImage({ app, browser, screen }, imageLabel, {
      height: 320,
      width: 320,
    })
    ownedPaths.push(imagePath)
    const imageId = idOf(imagePath)
    const withThumb = await fixtures.memory(
      'Published with thumbnail',
      'published',
      imageId,
    )

    const text = fixtures.label('Quiet systems and warm surfaces')
    const edited = fixtures.label('Quiet systems and soft lettering')
    const older = fixtures.label('Study 1')
    const newer = fixtures.label('Study 49')

    await browser.setViewport({ height: 844, width: 390 })
    await app.open('/inbox')
    const banner = screen.getByRole('banner')
    await waitForHydration(browser, 'header a[href="/memories"]')
    await banner.getByRole('link', 'Memories').tap()
    await expect(browser).toHaveURL(MEMORIES_PAGE)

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

    // Duplicate refusal + unsaved draft navigation guard.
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

    // Opening an evidence thumbnail drawer keeps the draft underneath.
    const thumbLink = screen
      .getByRole('listitem')
      .filter({ has: screen.getByText(withThumb) })
      .getByRole('list', 'Evidence')
      .getByRole('link', imageLabel)
    await expect(
      browser.locator(`[aria-label="Evidence"] a[href="${imagePath}"] img`),
    ).toBeVisible()
    await thumbLink.tap()
    const drawer = screen.getByRole('dialog', imageLabel)
    await expect(browser).toHaveURL(imagePath)
    await expect(drawer.getByRole('img', imageLabel)).toBeVisible()
    await drawer.getByRole('button', 'Close').tap()
    await expect(browser).toHaveURL(MEMORIES_PAGE)
    await expect(field).toHaveValue(text)
    await profile.getByRole('button', 'Cancel').tap()

    // Edit and delete.
    await profile.getByRole('button', `Edit ${text}`).tap()
    await field.fill(edited)
    await profile.getByRole('button', `Remove ${older}`).tap()
    await picker.fill(newer)
    await option(newer).tap()
    await save.tap()
    await field.waitFor({ state: 'hidden' })
    await expect(published.getByText(edited)).toBeVisible()
    await expect(published.getByRole('link', newer)).toBeVisible()

    await profile.getByRole('button', `Delete ${edited}`).tap()
    await screen
      .getByRole('alertdialog', 'Delete this memory?')
      .getByRole('button', 'Delete')
      .tap()
    await expect(published.getByText(edited)).toHaveCount(0)
  })

  test('Pending evidence of a published memory opens in the drawer over the Memories page, and Back returns there', {
    session: 'owner',
  }, async ({ app, browser, screen, fixtures }) => {
    const title = fixtures.label('Pending evidence')
    const itemId = await fixtures.item('Pending evidence', { status: 'inbox' })
    const memory = await fixtures.memory(
      'Published with pending evidence',
      'published',
      itemId,
    )
    const path = `/items/${itemId}`

    await app.open(MEMORIES_PAGE)
    await waitForHydration(browser, `a[href="${path}"]`)
    const entry = screen
      .getByRole('list', 'Published memories')
      .getByRole('listitem')
      .filter({ has: screen.getByText(memory) })
    await entry.getByRole('link', title).tap()

    const drawer = screen.getByRole('dialog', title)
    await expect(drawer.getByText('Synthetic evidence')).toBeVisible()
    await expect(browser).toHaveURL(path)
    // The page stays mounted under the drawer.
    await expect(
      browser.locator('[aria-label="Published memories"]'),
    ).toHaveCount(1)

    await browser.back()
    await expect(drawer).toBeHidden()
    await expect(browser).toHaveURL(MEMORIES_PAGE)
    await expect(entry.getByRole('link', title)).toBeVisible()
  })

  test('MCP save_memory and get_taste_profile round-trip through publish, discard, and evidence item deletion', {
    session: 'owner',
  }, async ({ app, browser, screen, fixtures }) => {
    const write = await mcpAccessToken({ app, browser, screen })
    const read = await mcpAccessToken(
      { app, browser, screen },
      'mcp:read',
      'read-only',
    )
    const removed = await fixtures.item('Removed evidence')
    const kept = await fixtures.item('Kept evidence')
    const approvedText = fixtures.label('Layered paper and bold shapes')
    const rejectedText = fixtures.label('Neon gradients')

    const approved = expect(
      toolData(
        await callTool(app, write, 'save_memory', {
          evidence: [removed, kept],
          text: approvedText,
        }),
      ),
    ).toMatchSchema(memorySchema)
    const rejected = expect(
      toolData(
        await callTool(app, write, 'save_memory', { text: rejectedText }),
      ),
    ).toMatchSchema(memorySchema)
    expect(approved).toMatchObject({
      evidence: [removed, kept],
      origin: 'agent',
      status: 'inbox',
    })

    await app.open(MEMORY_TAB)
    await waitForHydration(browser, '[aria-label="Inbox memories"] button')
    const list = screen.getByRole('list', 'Inbox memories')
    await list
      .getByRole('listitem')
      .filter({ has: screen.getByText(approvedText) })
      .getByRole('button', 'Publish')
      .tap()
    await expect(list.getByText(approvedText)).toHaveCount(0)
    await list
      .getByRole('listitem')
      .filter({ has: screen.getByText(rejectedText) })
      .getByRole('button', 'Discard')
      .tap()
    const confirmDialog = screen.getByRole('alertdialog')
    await confirmDialog.getByRole('button', 'Discard').tap()
    await expect(confirmDialog).toBeHidden()
    await expect(list.getByText(rejectedText)).toHaveCount(0)

    const beforeDelete = expect(
      toolData(await callTool(app, read, 'get_taste_profile')),
    ).toMatchSchema(profileSchema)
    expect(
      beforeDelete.memories.find(entry => entry.id === approved.id),
    ).toMatchObject({ evidence: [removed, kept], text: approvedText })
    expect(beforeDelete.notMyTaste).toContain(rejectedText)
    expect(beforeDelete.memories.some(entry => entry.id === rejected.id)).toBe(
      false,
    )

    // Deleting an evidence item removes it from memory evidence without deleting the memory.
    await deleteItemFromPage({ app, browser, screen }, `/items/${removed}`)

    const afterDelete = expect(
      toolData(await callTool(app, read, 'get_taste_profile')),
    ).toMatchSchema(profileSchema)
    expect(
      afterDelete.memories.find(entry => entry.id === approved.id),
    ).toMatchObject({ evidence: [kept], text: approvedText })
  })

  test('signed-out visitors get 404 on /inbox/memories and /memories with no memory text in HTML', async ({
    app,
    screen,
    fixtures,
  }) => {
    const pending = await fixtures.memory('Private pending study')
    const published = await fixtures.memory(
      'Private published study',
      'published',
    )
    for (const route of [MEMORY_TAB, MEMORIES_PAGE]) {
      // biome-ignore lint/performance/noAwaitInLoops: check each private route in turn
      await app.open(route)
      await expect(screen.getByRole('heading', 'Page not found')).toBeVisible()
      const response = await fetch(new URL(route, app.baseUrl))
      expect(response.status).toBe(404)
      const html = await response.text()
      expect(html).not.toContain(pending)
      expect(html).not.toContain(published)
    }
    await app.open('/')
    await expect(screen.getByRole('link', INBOX_LINK)).toHaveCount(0)
    await expect(
      screen.getByRole('banner').getByRole('link', 'Memories'),
    ).toHaveCount(0)
  })
})
