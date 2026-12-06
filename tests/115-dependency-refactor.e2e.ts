import { randomUUID } from 'node:crypto'
import { describe, test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'

const ownedTest = test.extend<{ ownedPaths: string[] }>({
  ownedPaths: async ({ app, browser, screen }, use) => {
    const paths: string[] = []
    try {
      await use(paths)
    } finally {
      const removeNext = async (index: number): Promise<void> => {
        const path = paths[index]
        if (!path) {
          return
        }
        await browser.goto(new URL(path, app.baseUrl).href, {
          waitUntil: 'networkidle',
        })
        await screen.getByRole('button', 'Delete item').tap()
        await screen.getByRole('button', 'Delete permanently').tap()
        await screen.getByRole('button', 'Add item').waitFor()
        await removeNext(index + 1)
      }
      await removeNext(0)
    }
  },
})

describe('dependency refactor user paths', { session: 'owner' }, () => {
  ownedTest(
    'adding a URL fetches its page title and persists its source',
    async ({ app, browser, ownedPaths, screen }) => {
      const source = `https://example.com/?verification115=${randomUUID()}`
      await app.open('/?add=true')
      await screen.getByRole('dialog', 'Add item').waitFor()
      await screen.getByRole('textbox', 'URL').fill(source)
      await screen.getByRole('textbox', 'Description').fill(source)
      await screen.getByRole('button', 'Publish item').tap()
      await screen.getByRole('dialog', 'Add item').waitFor({ state: 'hidden' })
      const link = screen
        .getByRole('article')
        .filter({ has: screen.getByText(source) })
        .getByRole('link')
      await link.waitFor()
      const path = await link.getAttribute('href')
      if (!path) {
        throw new Error('Published URL has no detail link')
      }
      ownedPaths.push(path)
      await app.open(path)
      await browser.reload()

      await expect(screen.getByRole('heading', 'Example Domain')).toBeVisible()
      await expect(screen.getByText(source)).toBeVisible()
      await expect(screen.getByRole('link', 'example.com')).toHaveAttribute(
        'href',
        source,
      )
    },
  )

  ownedTest(
    'editing an item persists its new title and leaves another item unchanged',
    async ({ app, browser, ownedPaths, screen }) => {
      const labels = [
        `Target 115 ${randomUUID()}`,
        `Control 115 ${randomUUID()}`,
      ] as const
      const publishNote = async (label: string) => {
        await app.open('/?add=true')
        await screen.getByRole('dialog', 'Add item').waitFor()
        await screen
          .getByRole('group', 'Item type')
          .getByRole('button', 'Note')
          .tap()
        await screen.getByRole('textbox', 'Note').fill(label)
        await screen.getByRole('textbox', 'Description').fill(label)
        await screen.getByRole('button', 'Publish item').tap()
        await screen
          .getByRole('dialog', 'Add item')
          .waitFor({ state: 'hidden' })
        const path = await screen.getByRole('link', label).getAttribute('href')
        if (!path) {
          throw new Error('Published note has no detail link')
        }
        ownedPaths.push(path)
      }
      await publishNote(labels[0])
      await publishNote(labels[1])
      await app.open(`${ownedPaths[0]}?edit=true`)
      await screen.getByRole('textbox', 'Title').waitFor()
      const edited = `Edited ${labels[0]}`

      await screen.getByRole('textbox', 'Title').fill(edited)
      await screen.getByRole('button', 'Save changes').tap()
      await screen.getByRole('textbox', 'Title').waitFor({ state: 'hidden' })
      await screen.getByRole('heading', edited).waitFor()
      await browser.reload()
      await screen.getByRole('heading', edited).waitFor()
      await app.open('/')

      await expect(screen.getByRole('link', edited)).toBeVisible()
      await expect(
        screen.getByRole('link', edited).getByText(labels[0]),
      ).toBeVisible()
      await expect(
        screen.getByRole('link', labels[1]).getByText(labels[1]),
      ).toBeVisible()
      await expect(screen.getByRole('link', labels[0])).toBeHidden()
    },
  )

  test('MCP discovery advertises the protected resource and OAuth endpoints', async ({
    app,
  }) => {
    const origin = app.baseUrl
    const resource = await fetch(
      `${origin}/.well-known/oauth-protected-resource/mcp`,
    )
    const authorization = await fetch(
      `${origin}/.well-known/oauth-authorization-server`,
    )

    expect(resource.status).toBe(200)
    const resourceBody = expect(await resource.json()).toMatchSchema(
      z.object({
        resource: z.literal(`${origin}/mcp`),
        authorization_servers: z.array(z.literal(`${origin}/api/auth`)).min(1),
        scopes_supported: z.array(z.string()),
      }),
    )
    expect(resourceBody.scopes_supported).toContain('mcp:read')
    expect(resourceBody.scopes_supported).toContain('mcp:write')
    expect(authorization.status).toBe(200)
    const authorizationBody = expect(await authorization.json()).toMatchSchema(
      z.object({
        issuer: z.literal(`${origin}/api/auth`),
        authorization_endpoint: z.literal(
          `${origin}/api/auth/oauth2/authorize`,
        ),
        token_endpoint: z.literal(`${origin}/api/auth/oauth2/token`),
        registration_endpoint: z.literal(`${origin}/api/auth/oauth2/register`),
        code_challenge_methods_supported: z.array(z.string()),
      }),
    )
    expect(authorizationBody.code_challenge_methods_supported).toContain('S256')
  })
})
