import { randomUUID } from 'node:crypto'
import type { Browser, WebApp } from '@e2e-dev/web'
import { describe, test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'
import { inboxWriterTest } from './support/inbox'
import { callTool, mcpAccessToken } from './support/mcp'

let accessToken: string | undefined
async function tokenFor(ui: {
  app: WebApp
  browser: Browser
  screen: Parameters<typeof mcpAccessToken>[0]['screen']
}) {
  accessToken ??= await mcpAccessToken(ui)
  return accessToken
}

const itemSchema = z.object({
  id: z.string(),
  status: z.string(),
  origin: z.string(),
  tags: z.array(z.string()),
})
const savedSchema = z.object({ duplicate: z.boolean(), item: itemSchema })

describe('One item intake', { session: 'owner' }, () => {
  test('unsafe link failures appear above the add form', async ({
    app,
    browser,
    screen,
  }) => {
    await app.open('/?add=true')
    await screen.getByRole('textbox', 'URL').fill('http://127.0.0.1/private')
    await screen.getByRole('button', 'Publish item').tap()

    await expect(screen.getByRole('alert')).toHaveText(
      'Use a public HTTP or HTTPS URL.',
    )
    expect(
      await browser.evaluate(() => {
        const alert = document.querySelector('[role=alert]')
        const form = document.querySelector('[role=dialog] form')
        return (
          !!alert &&
          !!form &&
          !!(
            alert.compareDocumentPosition(form) ===
            Node.DOCUMENT_POSITION_FOLLOWING
          )
        )
      }),
    ).toBe(true)
  })

  test('web intake rejects note source URLs under the source field', async ({
    app,
    browser,
  }) => {
    await app.open('/')
    const result = await browser.evaluate(async () => {
      const modulePath = '/src/lib/items/add.ts'
      const { addManualItem } = await import(modulePath)
      const data = new FormData()
      data.set('type', 'note')
      data.set('note', 'Synthetic source validation')
      data.set('sourceUrl', 'https://example.com')
      return await addManualItem({ data })
    })

    expect(result.fieldErrors.sourceUrl).toBe(
      'Notes cannot have a source URL. Use creditUrl to cite a source.',
    )
  })

  test('MCP rejects note source URLs and publishing overrides', async ({
    app,
    browser,
    screen,
  }) => {
    const token = await tokenFor({ app, browser, screen })
    const note = {
      type: 'note',
      note: 'Synthetic note',
      description: 'Synthetic study',
    }
    const source = await callTool(app, token, 'save_item', {
      ...note,
      sourceUrl: 'https://example.com',
    })
    const override = await callTool(app, token, 'save_item', {
      ...note,
      status: 'published',
    })

    expect(source.body.result?.isError).toBe(true)
    expect(source.body.result?.content[0]?.text).toContain('Use creditUrl')
    expect(override.body.result?.isError).toBe(true)
  })

  test('MCP rejects unreachable required image URLs', async ({
    app,
    browser,
    screen,
  }) => {
    const token = await tokenFor({ app, browser, screen })
    const response = await callTool(app, token, 'save_item', {
      type: 'image',
      imageUrl: 'http://127.0.0.1/private.png',
      description: 'Synthetic inaccessible image',
    })

    expect(response.body.result?.isError).toBe(true)
    expect(response.body.result?.content[0]?.text).toContain('public')
  })

  inboxWriterTest(
    'agent saves persist in inbox and discarded image sources cannot return',
    async ({ app, browser, screen }) => {
      const token = await tokenFor({ app, browser, screen })
      const title = `Intake 81 ${randomUUID()}`
      const input = {
        type: 'image',
        title,
        description: 'Synthetic single pixel study',
        imageBase64: Buffer.concat([
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1kAAAAASUVORK5CYII=',
            'base64',
          ),
          Buffer.from(title),
        ]).toString('base64'),
        imageContentType: 'image/png',
        tags: ['first'],
      }
      const initial = await callTool(app, token, 'save_item', input)
      const saved = expect(
        JSON.parse(initial.body.result?.content[0]?.text ?? 'null'),
      ).toMatchSchema(savedSchema)
      const duplicate = await callTool(app, token, 'save_item', {
        ...input,
        tags: ['second'],
      })
      const merged = expect(
        JSON.parse(duplicate.body.result?.content[0]?.text ?? 'null'),
      ).toMatchSchema(savedSchema)
      await app.open('/inbox')
      await screen.getByRole('link', title).waitFor()
      await browser.goto(`${app.baseUrl}/inbox`, { waitUntil: 'networkidle' })
      await screen
        .getByRole('listitem')
        .filter({ has: screen.getByRole('link', title) })
        .getByRole('button', 'Discard')
        .tap()
      await screen.getByRole('alertdialog').getByRole('button', 'Discard').tap()
      await screen.getByRole('link', title).waitFor({ state: 'hidden' })
      const rejected = await callTool(app, token, 'save_item', input)
      await app.open('/inbox/discarded')

      expect(saved.item.status).toBe('inbox')
      expect(saved.item.origin).toBe('agent')
      expect(merged.duplicate).toBe(true)
      expect(merged.item.id).toBe(saved.item.id)
      expect(merged.item.tags).toEqual(['first', 'second'])
      expect(rejected.body.result?.isError).toBe(true)
      expect(rejected.body.result?.content[0]?.text).toContain('Skip it')
      await expect(screen.getByRole('button', `Forget ${title}`)).toBeVisible()
    },
  )
})
