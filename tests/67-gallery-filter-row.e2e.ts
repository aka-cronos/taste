import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { callTool, mcpAccessToken } from './support/mcp'
import { ownedInboxWriterTest, ownedTest } from './support/owned'
import { publishNote } from './support/publish-note'

const tagName = 'Tags (match all selected)'

describe('Gallery filter row', { session: 'owner' }, () => {
  // Uses an MCP client, so it holds the shared lock.
  ownedInboxWriterTest(
    'keeps the filters in one desktop row with 200 tags',
    async ({ app, browser, ownedPaths, screen }) => {
      const prefix = `layout-${randomUUID().slice(0, 8)}`
      const title = 'Desktop filter layout'
      await browser.setViewport({ width: 1280, height: 900 })
      ownedPaths.push(await publishNote({ app, screen }, title))
      const firstCard = screen.getByRole('article').first()
      await firstCard.waitFor()
      const before = await firstCard.boundingBox()

      const token = await mcpAccessToken({ app, browser, screen })
      await [0, 1, 2, 3].reduce(async (previous, batch) => {
        await previous
        const label = `${title} ${prefix} ${batch}`
        const tags = Array.from(
          { length: 50 },
          (_, index) =>
            `${prefix}-${String(batch * 50 + index).padStart(3, '0')}`,
        )
        const path = await publishNote({ app, screen }, label)
        ownedPaths.push(path)
        const { body, status } = await callTool(app, token, 'update_item', {
          id: path.slice('/items/'.length),
          tags,
        })
        expect(status).toBe(200)
        expect(body.result?.isError ?? false).toBe(false)
      }, Promise.resolve())
      await browser.goto(app.baseUrl, { waitUntil: 'networkidle' })
      const tags = screen.getByRole('combobox', tagName)
      const search = screen.getByRole('searchbox', 'Search')
      const type = screen.getByRole('combobox', 'Type')
      await tags.fill(prefix)
      await expect(
        screen.getByRole('listbox', tagName).getByRole('option'),
      ).toHaveCount(200)
      await tags.press('Escape')

      const searchBox = await search.boundingBox()
      const tagsBox = await tags.boundingBox()
      const typeBox = await type.boundingBox()
      const after = await firstCard.boundingBox()
      assert(
        searchBox && tagsBox && typeBox && before && after,
        'Expected visible filters and gallery cards',
      )
      expect(searchBox.x).toBeLessThan(tagsBox.x)
      expect(tagsBox.x).toBeLessThan(typeBox.x)
      expect(
        Math.abs(
          searchBox.y + searchBox.height / 2 - tagsBox.y - tagsBox.height / 2,
        ),
      ).toBeLessThan(5)
      expect(
        Math.abs(searchBox.y + searchBox.height - typeBox.y - typeBox.height),
      ).toBeLessThan(5)
      expect(Math.abs(after.y - before.y)).toBeLessThan(5)
    },
  )

  ownedTest(
    'narrows tag options and adds and removes chips',
    async ({ app, ownedPaths, screen }) => {
      const prefix = `chips-${randomUUID().slice(0, 8)}`
      const ink = `${prefix}-ink`
      const paper = `${prefix}-paper`
      ownedPaths.push(
        await publishNote({ app, screen }, prefix, { tags: [ink, paper] }),
      )

      const tags = screen.getByRole('combobox', tagName)
      await tags.fill(ink)
      await expect(
        screen.getByRole('listbox', tagName).getByRole('option'),
      ).toHaveCount(1)
      await screen.getByRole('option', ink).tap()
      await tags.fill(paper)
      await screen.getByRole('option', paper).tap()
      const removeInk = screen.getByRole('button', `Remove ${ink}`)
      const removePaper = screen.getByRole('button', `Remove ${paper}`)
      await expect(removeInk).toBeVisible()
      await removePaper.tap()

      await expect(removeInk).toBeVisible()
      await expect(removePaper).toHaveCount(0)
    },
  )

  ownedTest(
    'matches all tags and restores them from the URL on reload',
    async ({ app, browser, ownedPaths, screen }) => {
      const prefix = `and-${randomUUID().slice(0, 8)}`
      const ink = `${prefix}-ink`
      const paper = `${prefix}-paper`
      const both = `${prefix} both tags`
      const onlyInk = `${prefix} ink only`
      ownedPaths.push(
        await publishNote({ app, screen }, onlyInk, { tags: [ink] }),
      )
      ownedPaths.push(
        await publishNote({ app, screen }, both, { tags: [ink, paper] }),
      )

      const tags = screen.getByRole('combobox', tagName)
      await tags.fill(ink)
      await screen.getByRole('option', ink).tap()
      await expect(screen.getByRole('link', onlyInk)).toBeVisible()
      await tags.fill(paper)
      await screen.getByRole('option', paper).tap()
      const expected = JSON.stringify([ink, paper])
      await expect
        .poll(async () => new URL(await browser.url()).searchParams.get('tags'))
        .toBe(expected)
      await browser.reload()

      await expect(screen.getByRole('link', both)).toBeVisible()
      await expect(screen.getByRole('link', onlyInk)).toHaveCount(0)
      await expect(screen.getByRole('button', `Remove ${ink}`)).toBeVisible()
      await expect(screen.getByRole('button', `Remove ${paper}`)).toBeVisible()
      expect(new URL(await browser.url()).searchParams.get('tags')).toBe(
        expected,
      )
    },
  )

  ownedTest(
    'keeps the match-all name while open and accepts keyboard selection',
    async ({ app, ownedPaths, screen }) => {
      const tag = `keyboard-${randomUUID().slice(0, 8)}`
      ownedPaths.push(await publishNote({ app, screen }, tag, { tags: [tag] }))
      const tags = screen.getByRole('combobox', tagName)

      await expect(tags).toHaveAttribute('aria-expanded', 'false')
      await tags.press('ArrowDown')
      await tags.fill(tag)

      await expect(tags).toHaveAccessibleName(tagName)
      await expect(tags).toHaveAttribute('aria-expanded', 'true')
      await expect(screen.getByRole('listbox', tagName)).toBeVisible()
      await tags.press('ArrowDown')
      await tags.press('Enter')
      await expect(screen.getByRole('button', `Remove ${tag}`)).toBeVisible()
    },
  )

  ownedTest(
    'wraps the controls and keeps the gallery within a narrow viewport',
    async ({ app, browser, ownedPaths, screen }) => {
      const tag = `mobile-${randomUUID()}`
      ownedPaths.push(
        await publishNote({ app, screen }, 'Mobile filter layout', {
          tags: [tag],
        }),
      )
      await browser.setViewport({ width: 390, height: 844 })
      const tags = screen.getByRole('combobox', tagName)
      await tags.fill(tag)
      await screen.getByRole('option', tag).tap()

      await expect(screen.getByRole('button', `Remove ${tag}`)).toBeVisible()
      const search = await screen.getByRole('searchbox', 'Search').boundingBox()
      const tagBox = await tags.boundingBox()
      const type = await screen.getByRole('combobox', 'Type').boundingBox()
      assert(search && tagBox && type, 'Expected visible filters')
      expect(search.y + search.height).toBeLessThan(tagBox.y)
      expect(tagBox.y + tagBox.height).toBeLessThan(type.y)
      await expect
        .poll(() =>
          browser.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        )
        .toBe(true)
    },
  )

  ownedTest(
    'hides the search label visually and removes the Search button',
    async ({ app, browser, screen }) => {
      await app.open('/')

      await expect(
        screen.getByRole('button', 'Search', { exact: true }),
      ).toHaveCount(0)
      expect(
        await browser.evaluate(() => {
          const label =
            document.querySelector<HTMLInputElement>('input[type=search]')
              ?.labels?.[0]
          return (
            label?.textContent === 'Search' &&
            label.getBoundingClientRect().height <= 1
          )
        }),
      ).toBe(true)
    },
  )

  ownedTest(
    'places a decorative search icon inside the input group',
    async ({ app, browser }) => {
      await app.open('/')

      const icon = browser.locator(
        '[data-slot=input-group]:has(input[type=search]) svg.lucide-search',
      )
      await expect(icon).toBeVisible()
      await expect(icon).toHaveAttribute('aria-hidden', 'true')
    },
  )

  ownedTest('shows Search as the placeholder', async ({ app, screen }) => {
    await app.open('/')

    await expect(screen.getByRole('searchbox', 'Search')).toHaveAttribute(
      'placeholder',
      'Search',
    )
  })

  ownedTest(
    'uses the accessible Search name and applies q on Enter',
    async ({ app, browser, ownedPaths, screen }) => {
      const title = `Query ${randomUUID().slice(0, 8)}`
      const other = `Unrelated ${randomUUID().slice(0, 8)}`
      ownedPaths.push(await publishNote({ app, screen }, other))
      ownedPaths.push(await publishNote({ app, screen }, title))
      const search = screen.getByRole('searchbox', 'Search')

      await search.fill(title)
      await search.press('Enter')

      await expect
        .poll(async () => new URL(await browser.url()).searchParams.get('q'))
        .toBe(title)
      await expect(search).toHaveAccessibleName('Search')
      await expect(screen.getByRole('link', title)).toBeVisible()
      await expect(screen.getByRole('link', other)).toHaveCount(0)
    },
  )
})
