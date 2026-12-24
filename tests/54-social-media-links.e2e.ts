import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'
import { callTool, mcpAccessToken, toolData } from './support/mcp'
import { file } from './support/media-file'
import {
  ownedInboxWriterTest,
  ownedTest,
  waitForItemInteractivity,
} from './support/owned'
import { publishImage } from './support/publish-image'

const itemSchema = z.object({
  description: z.string(),
  id: z.string(),
  media: z.array(z.object({ kind: z.string(), url: z.url() })),
  sourceUrl: z.string(),
  tags: z.array(z.string()),
  title: z.string(),
  type: z.enum(['image', 'link']),
})

const savedSchema = z.object({ duplicate: z.boolean(), item: itemSchema })

describe('Social media links', { session: 'owner' }, () => {
  ownedTest(
    'Unsupported or blocked links still save without metadata',
    async ({ app, browser, ownedPaths, screen }) => {
      const host = `social-${randomUUID()}.invalid`
      const source = `https://${host}/post`
      await app.open('/?add=true')
      const dialog = screen.getByRole('dialog', 'Add item')
      await dialog.getByRole('textbox', 'URL').fill(source)
      await dialog.getByRole('button', 'Publish item').tap()
      await dialog.waitFor({ state: 'hidden' })
      const path = await screen.getByRole('link', host).getAttribute('href')
      if (!path) {
        throw new Error('The saved link has no item path.')
      }
      ownedPaths.push(path)
      await app.open(path)

      await expect(screen.getByRole('link', 'Open link')).toHaveAttribute(
        'href',
        source,
      )
      // A title or description would come before the link, whatever its markup.
      // What follows the source depends on the owner's collections.
      await expect
        .poll(() =>
          browser.evaluate(() => {
            const editor = document.querySelector('article #edit')
            return {
              images: document.querySelectorAll('article img').length,
              text: [...(editor?.parentElement?.children ?? [])]
                .filter(element => element !== editor)
                .slice(0, 2)
                .map(element => element.textContent),
            }
          }),
        )
        .toEqual({
          images: 0,
          text: ['Open link', `Source${host}`],
        })
    },
  )

  ownedInboxWriterTest(
    'A duplicate agent save only merges tags until the first item is deleted',
    async ({ app, browser, ownedPaths, screen }) => {
      const token = await mcpAccessToken({ app, browser, screen })
      const sourceUrl = `https://social.invalid/post/${randomUUID()}`
      const textPost = {
        description: 'Synthetic text-only post',
        sourceUrl,
        tags: ['text-only'],
        title: 'Original post',
        type: 'link',
      }
      const original = expect(
        toolData(await callTool(app, token, 'save_item', textPost)),
      ).toMatchSchema(savedSchema)
      const path = `/items/${original.item.id}`
      ownedPaths.push(path)

      await app.open(path)
      const agentPost = {
        description: 'Synthetic complete post from an agent',
        media: [file('image/png')],
        sourceUrl,
        tags: ['with-media'],
        title: 'Complete post',
        type: 'image',
      }
      const duplicate = expect(
        toolData(await callTool(app, token, 'save_item', agentPost)),
      ).toMatchSchema(savedSchema)

      await waitForItemInteractivity(browser)
      await screen.getByRole('button', 'Delete item').tap()
      await screen.getByRole('button', 'Delete permanently').tap()
      await screen.getByRole('button', 'Add item').waitFor()
      ownedPaths.pop()

      const replacement = expect(
        toolData(await callTool(app, token, 'save_item', agentPost)),
      ).toMatchSchema(savedSchema)
      const replacementPath = `/items/${replacement.item.id}`
      ownedPaths.push(replacementPath)
      await app.open(replacementPath)

      expect(original.duplicate).toBe(false)
      expect(original.item).toMatchObject({ ...textPost, media: [] })
      expect(duplicate.duplicate).toBe(true)
      expect(duplicate.item).toEqual({
        ...original.item,
        tags: ['text-only', 'with-media'],
      })
      expect(replacement.duplicate).toBe(false)
      expect(replacement.item.id).not.toBe(original.item.id)
      expect(replacement.item).toMatchObject({
        description: agentPost.description,
        sourceUrl,
        title: agentPost.title,
        type: 'image',
      })
      expect(replacement.item.media).toHaveLength(1)
      await expect(screen.getByRole('heading', agentPost.title)).toBeVisible()
      await expect(screen.getByRole('img', agentPost.title)).toBeVisible()
    },
  )

  ownedInboxWriterTest(
    'A saved link can be edited and its picture saved as a separate image',
    async ({ app, browser, ownedPaths, screen }) => {
      const token = await mcpAccessToken({ app, browser, screen })
      const sourceUrl = `https://social.invalid/post/${randomUUID()}`
      const saved = expect(
        toolData(
          await callTool(app, token, 'save_item', {
            description: 'Initial description',
            sourceUrl,
            title: 'Initial title',
            type: 'link',
          }),
        ),
      ).toMatchSchema(savedSchema)
      const linkPath = `/items/${saved.item.id}`
      ownedPaths.push(linkPath)
      await app.open(linkPath)
      await waitForItemInteractivity(browser)
      await screen.getByRole('button', 'Edit item').tap()
      await screen.getByRole('textbox', 'Title').fill('Edited post')
      await screen
        .getByRole('textbox', 'Description')
        .fill('Edited post description')
      await screen.getByRole('button', 'Save changes').tap()
      await expect(screen.getByRole('heading', 'Edited post')).toBeVisible()

      const imageLabel = `Separate image ${randomUUID()}`
      const imagePath = await publishImage(
        { app, browser, screen },
        imageLabel,
        {
          height: 160,
          width: 240,
        },
      )
      ownedPaths.push(imagePath)
      await app.open(imagePath)
      await expect(screen.getByRole('img', imageLabel)).toBeVisible()
      await app.open(linkPath)

      expect(imagePath).not.toBe(linkPath)
      await expect(screen.getByRole('heading', 'Edited post')).toBeVisible()
      await expect(screen.getByText('Edited post description')).toBeVisible()
      await expect(screen.getByRole('link', 'Open link')).toHaveAttribute(
        'href',
        sourceUrl,
      )
    },
  )
})
