import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'
import { inboxWriterTest } from './support/inbox'
import { callTool, mcpAccessToken } from './support/mcp'
import { publishNote } from './support/publish-note'

const ownerItem = z.object({
  id: z.string(),
  title: z.string().nullable(),
  status: z.enum(['inbox', 'published']),
  origin: z.enum(['agent', 'manual']),
  creditAuthor: z.string().nullable(),
  creditUrl: z.string().nullable(),
  tags: z.array(z.string()),
  image: z.object({ url: z.string() }).nullable(),
})
const tagList = z.array(z.object({ name: z.string(), count: z.number() }))
const pixel =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1kAAAAASUVORK5CYII='

let accessToken: string | undefined

type Call = (name: string, args?: Record<string, unknown>) => Promise<unknown>
const itemTest = inboxWriterTest.extend<{ api: Call; ownedIds: Set<string> }>({
  ownedIds: async ({ app, browser, screen }, use) => {
    const ids = new Set<string>()
    const cookies = await browser.cookies()
    try {
      await use(ids)
    } finally {
      await browser.setCookies(cookies)
      const removeNext = async (index: number): Promise<void> => {
        const id = [...ids][index]
        if (!id) {
          return
        }
        await browser.goto(`${app.baseUrl}/items/${id}`, {
          waitUntil: 'networkidle',
        })
        const editor = screen.getByRole('region', 'Manage item')
        await expect
          .poll(
            async () =>
              (await editor.isVisible()) ||
              (await screen.getByRole('heading', 'Item not found').isVisible()),
          )
          .toBe(true)
        if (await editor.isVisible()) {
          const confirmation = screen.getByRole('alertdialog')
          await expect(async () => {
            if (!(await confirmation.isVisible())) {
              await editor.getByRole('button', 'Delete item').tap()
            }
            await expect(confirmation).toBeVisible()
          }).toPass()
          await confirmation.getByRole('button', 'Delete permanently').tap()
          await screen.getByRole('button', 'Add item').waitFor()
        }
        await removeNext(index + 1)
      }
      await removeNext(0)
    }
  },
  api: async ({ app, browser, screen, ownedIds }, use) => {
    accessToken ??= await mcpAccessToken({ app, browser, screen })
    const token = accessToken
    await use(async (name, args = {}) => {
      const response = await callTool(app, token, name, args)
      if (response.status !== 200 || response.body.result?.isError) {
        throw new Error(`MCP ${name} failed: ${JSON.stringify(response)}`)
      }
      const value: unknown = JSON.parse(
        response.body.result?.content[0]?.text ?? 'null',
      )
      if (name === 'save_item') {
        ownedIds.add(z.object({ item: ownerItem }).parse(value).item.id)
      }
      return value
    })
  },
})

const note = (title: string, tags: string[] = []) => ({
  type: 'note',
  title,
  tags,
  note: title,
  description: 'Synthetic geometric study for issue 80.',
  creditAuthor: 'Synthetic Author',
  creditUrl: 'https://example.com/author',
})

describe('Item store user paths', { session: 'owner' }, () => {
  itemTest(
    'MCP reads and writes return OwnerItem and remove orphan tags',
    async ({ api }) => {
      const title = `Store 80 ${randomUUID()}`
      const orphan = `orphan-${randomUUID()}`
      const kept = `kept-${randomUUID()}`
      const saved = expect(
        await api('save_item', note(title, [orphan.toUpperCase()])),
      ).toMatchSchema(
        z.object({ duplicate: z.literal(false), item: ownerItem }),
      )
      const read = expect(
        await api('get_item', { id: saved.item.id }),
      ).toMatchSchema(ownerItem)
      const search = expect(
        await api('search_items', { q: title, status: 'inbox' }),
      ).toMatchSchema(
        z.object({
          items: z.array(ownerItem),
          nextCursor: z.string().nullable(),
        }),
      )

      const updated = expect(
        await api('update_item', {
          id: read.id,
          tags: [kept],
          title: `${title} edited`,
        }),
      ).toMatchSchema(ownerItem)
      const persisted = expect(
        await api('get_item', { id: read.id }),
      ).toMatchSchema(ownerItem)
      const tags = expect(await api('list_tags')).toMatchSchema(tagList)

      expect(read.status).toBe('inbox')
      expect(read.origin).toBe('agent')
      expect(read.creditAuthor).toBe('Synthetic Author')
      expect(read.creditUrl).toBe('https://example.com/author')
      expect(read.tags).toEqual([orphan])
      expect(search.items.map(item => item.id)).toContain(read.id)
      expect(updated.tags).toEqual([kept])
      expect(persisted.title).toBe(`${title} edited`)
      expect(tags.some(tag => tag.name === orphan)).toBe(false)
      expect(tags.find(tag => tag.name === kept)?.count).toBe(1)
    },
  )

  itemTest(
    'the editor and add form suggest the same inbox-only owner tags',
    async ({ app, api, browser, screen }) => {
      const tag = `owner-${randomUUID()}`
      const { item } = expect(
        await api('save_item', note(`Owner tags ${randomUUID()}`, [tag])),
      ).toMatchSchema(z.object({ item: ownerItem }))
      await browser.goto(`${app.baseUrl}/items/${item.id}?edit=true`, {
        waitUntil: 'networkidle',
      })
      await screen.getByRole('combobox', 'Tags').fill(tag)
      await screen.getByRole('option', tag).waitFor()
      await browser.goto(`${app.baseUrl}/?add=true`, {
        waitUntil: 'networkidle',
      })

      await screen.getByRole('combobox', 'Tags').fill(tag)
      const tags = expect(await api('list_tags')).toMatchSchema(tagList)

      await expect(screen.getByRole('option', tag)).toBeVisible()
      expect(tags.find(entry => entry.name === tag)?.count).toBe(1)
    },
  )

  itemTest(
    'the owner drawer preserves raw credit when the computed label is different',
    async ({ app, api, browser, screen }) => {
      const title = `Drawer ${randomUUID()}`
      const { item } = expect(
        await api('save_item', {
          ...note(title),
          creditAuthor: '',
          creditUrl: 'https://example.com/author',
        }),
      ).toMatchSchema(z.object({ item: ownerItem }))
      await browser.goto(`${app.baseUrl}/items/${item.id}`, {
        waitUntil: 'networkidle',
      })
      await screen.getByRole('button', 'Publish item').tap()
      await screen.getByRole('button', 'Move to inbox').waitFor()
      await browser.goto(`${app.baseUrl}/`, { waitUntil: 'networkidle' })

      await screen.getByRole('link', title).tap()
      await screen.getByRole('button', 'Edit item').tap()

      await expect(screen.getByRole('dialog', title)).toBeVisible()
      await expect(screen.getByRole('textbox', 'Credit author')).toHaveValue('')
      await expect(screen.getByRole('textbox', 'Credit URL')).toHaveValue(
        'https://example.com/author',
      )
    },
  )

  itemTest(
    'public gallery, detail, tags, inbox and media never expose an inbox image',
    async ({ app, api, browser, ownedIds, screen }) => {
      const publicTag = `public-${randomUUID()}`
      const path = await publishNote({ app, screen }, publicTag, {
        tags: [publicTag],
      })
      ownedIds.add(path.slice('/items/'.length))
      const title = `Private ${randomUUID()}`
      const tag = `private-${randomUUID()}`
      const { item } = expect(
        await api('save_item', {
          type: 'image',
          title,
          description: title,
          tags: [tag],
          imageBase64: Buffer.concat([
            Buffer.from(pixel, 'base64'),
            Buffer.from(title),
          ]).toString('base64'),
          imageContentType: 'image/png',
        }),
      ).toMatchSchema(
        z.object({
          item: ownerItem.extend({ image: z.object({ url: z.string() }) }),
        }),
      )
      const media = await fetch(item.image.url)
      const detail = await fetch(`${app.baseUrl}/items/${item.id}`)
      const inbox = await fetch(`${app.baseUrl}/inbox`)
      const discarded = await fetch(`${app.baseUrl}/inbox/discarded`)
      const filtered = await fetch(
        `${app.baseUrl}/?q=${encodeURIComponent(title)}&tags=${encodeURIComponent(JSON.stringify([tag]))}`,
      )
      await browser.clearCookies()
      await browser.goto(`${app.baseUrl}/`, { waitUntil: 'networkidle' })
      const visible = await screen.getByRole('link', title).count()
      await screen.getByRole('combobox', 'Tags (match all selected)').tap()
      await expect(screen.getByRole('option', publicTag)).toBeVisible()
      const privateTagCount = await screen.getByRole('option', tag).count()
      await app.open(`/items/${item.id}`)

      expect(media.status).toBe(404)
      expect(detail.status).toBe(404)
      expect(inbox.status).toBe(404)
      expect(discarded.status).toBe(404)
      expect(await filtered.text()).not.toContain(`/items/${item.id}`)
      expect(visible).toBe(0)
      expect(privateTagCount).toBe(0)
      await expect(screen.getByText('Item not found')).toBeVisible()
    },
  )

  for (const action of ['Publish', 'Discard', 'Delete'] as const) {
    itemTest(
      `${action.toLowerCase()} toast counts changed items when another tab already handled a selected item`,
      async ({ app, api, browser, screen }) => {
        const titles = [
          `First ${randomUUID()}`,
          `Second ${randomUUID()}`,
        ] as const
        await Promise.all(titles.map(title => api('save_item', note(title))))
        await browser.goto(`${app.baseUrl}/inbox`, { waitUntil: 'networkidle' })
        await screen.getByRole('checkbox', `Select ${titles[0]}`).check()
        await screen.getByRole('checkbox', `Select ${titles[1]}`).check()
        const performAction = async () => {
          await screen.getByRole('button', `${action} selected`).tap()
          if (action !== 'Publish') {
            await screen
              .getByRole('alertdialog')
              .getByRole(
                'button',
                action === 'Delete' ? 'Delete permanently' : 'Discard',
              )
              .tap()
          }
        }
        const [first] = await browser.tabs()
        const other = await browser.newTab()
        await other.activate()
        await browser.goto(`${app.baseUrl}/inbox`, { waitUntil: 'networkidle' })
        await screen.getByRole('checkbox', `Select ${titles[0]}`).check()
        await performAction()
        await screen.getByRole('link', titles[0]).waitFor({ state: 'hidden' })
        await other.close()
        await first?.activate()

        await performAction()

        await expect(
          screen.getByText(
            action === 'Publish'
              ? 'Published 1 item to your gallery.'
              : `${action === 'Delete' ? 'Deleted' : 'Discarded'} 1 item.`,
          ),
        ).toBeVisible()
        await expect(screen.getByRole('link', titles[1])).toBeHidden()
      },
    )
  }

  itemTest(
    'concurrent image saves merge tags and a manual save clears the discard entry',
    async ({ app, api, browser, screen, ownedIds }) => {
      const title = `Concurrent ${randomUUID()}`
      const imageBase64 = Buffer.concat([
        Buffer.from(pixel, 'base64'),
        Buffer.from(title),
      ]).toString('base64')
      const image = {
        type: 'image',
        title,
        description: title,
        imageBase64,
        imageContentType: 'image/png',
      }
      const saves = await Promise.all(
        ['one', 'two', 'three'].map(tag =>
          api('save_item', { ...image, tags: [tag] }),
        ),
      )
      const parsed = saves.map(saved =>
        expect(saved).toMatchSchema(
          z.object({ item: ownerItem, duplicate: z.boolean() }),
        ),
      )
      const id = parsed[0]?.item.id ?? ''
      const merged = expect(await api('get_item', { id })).toMatchSchema(
        ownerItem,
      )
      await browser.goto(`${app.baseUrl}/inbox`, { waitUntil: 'networkidle' })
      await screen
        .getByRole('listitem')
        .filter({ has: screen.getByRole('link', title) })
        .getByRole('button', 'Discard')
        .tap()
      await screen.getByRole('alertdialog').getByRole('button', 'Discard').tap()
      await screen.getByRole('link', title).waitFor({ state: 'hidden' })
      await browser.goto(`${app.baseUrl}/inbox/discarded`, {
        waitUntil: 'networkidle',
      })
      await screen.getByRole('button', `Forget ${title}`).waitFor()
      await browser.goto(`${app.baseUrl}/?add=true`, {
        waitUntil: 'networkidle',
      })
      await screen
        .getByRole('group', 'Item type')
        .getByRole('button', 'Image')
        .tap()
      await browser.evaluate(base64 => {
        const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
        const input =
          document.querySelector<HTMLInputElement>('input[type=file]')
        if (!input) {
          throw new Error('Image upload input missing')
        }
        const files = new DataTransfer()
        files.items.add(
          new File([bytes], 'synthetic.png', { type: 'image/png' }),
        )
        input.files = files.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      }, imageBase64)
      await screen.getByRole('textbox', 'Description').fill(title)

      await screen.getByRole('button', 'Publish item').tap()
      await screen.getByRole('dialog', 'Add item').waitFor({ state: 'hidden' })
      const restored = expect(
        await api('search_items', { q: title }),
      ).toMatchSchema(z.object({ items: z.array(ownerItem) }))
      const [restoredItem] = restored.items
      if (restoredItem) {
        ownedIds.add(restoredItem.id)
      }
      await app.open('/inbox/discarded')

      expect(new Set(parsed.map(saved => saved.item.id)).size).toBe(1)
      expect(parsed.filter(saved => !saved.duplicate)).toHaveLength(1)
      expect(merged.tags).toEqual(['one', 'three', 'two'])
      expect(restored.items).toHaveLength(1)
      expect(restoredItem?.status).toBe('published')
      await expect(screen.getByRole('button', `Forget ${title}`)).toBeHidden()
    },
  )
})
