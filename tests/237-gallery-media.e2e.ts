import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
  idOf,
  ownedInboxWriterTest,
  ownedTest,
  waitForItemInteractivity,
} from './support/owned'
import { publishImage } from './support/publish-image'
import { seedItems } from './support/seed-items'

const originalOf = (path: string) => `/media/items/${idOf(path)}`

describe('Gallery media', { session: 'owner' }, () => {
  ownedTest(
    'published files can be stored and revalidated without a body',
    async ({ app, browser, screen, ownedPaths }) => {
      const fixtures = { app, browser, screen }
      const path = await publishImage(
        fixtures,
        `Published media ${randomUUID()}`,
        {
          height: 120,
          width: 180,
        },
      )
      ownedPaths.push(path)
      const url = new URL(originalOf(path), app.baseUrl)
      const original = await fetch(url)
      const etag = original.headers.get('etag') ?? ''
      await original.arrayBuffer()

      const current = await fetch(url, { headers: { 'If-None-Match': etag } })

      expect(original.status).toBe(200)
      expect(etag).toBeTruthy()
      expect(original.headers.get('cache-control')).toBe('private, no-cache')
      expect(current.status).toBe(304)
      expect((await current.arrayBuffer()).byteLength).toBe(0)
    },
  )

  ownedInboxWriterTest(
    'moving a published image to the inbox invalidates the visitor’s cached URL',
    async ({ app, browser, screen, ownedPaths }) => {
      const fixtures = { app, browser, screen }
      const label = `Cached media ${randomUUID()}`
      const path = await publishImage(fixtures, label, {
        height: 120,
        width: 180,
      })
      ownedPaths.push(path)
      const url = originalOf(path)
      const cached = await browser.evaluate(async href => {
        const response = await fetch(href, { credentials: 'omit' })
        await response.arrayBuffer()
        return { status: response.status, etag: response.headers.get('etag') }
      }, url)
      await app.open(path)
      await waitForItemInteractivity(browser)

      await screen.getByRole('button', 'Move to inbox').tap()
      await screen.getByText('Inbox · only you can see this').waitFor()
      const after = await browser.evaluate(
        async ({ href, etag }) => {
          const owner = await fetch(href, { cache: 'no-cache' })
          const visitor = await fetch(href, {
            cache: 'no-cache',
            credentials: 'omit',
            headers: { 'If-None-Match': etag ?? '' },
          })
          return {
            ownerCache: owner.headers.get('cache-control'),
            ownerStatus: owner.status,
            visitorCache: visitor.headers.get('cache-control'),
            visitorStatus: visitor.status,
          }
        },
        { href: url, etag: cached.etag },
      )

      expect(cached.status).toBe(200)
      expect(cached.etag).toBeTruthy()
      expect(after).toEqual({
        ownerCache: 'private, no-store',
        ownerStatus: 200,
        visitorCache: 'no-store',
        visitorStatus: 404,
      })
    },
  )

  ownedTest(
    'shows a new gallery preview at 600 px',
    async ({ app, browser, screen, ownedPaths }) => {
      const fixtures = { app, browser, screen }
      const label = `Preview width ${randomUUID()}`
      ownedPaths.push(
        await publishImage(fixtures, label, { height: 1600, width: 2400 }),
      )

      const image = browser.locator(`img[alt="${label}"]:visible`)
      await image.waitFor()
      const src = await image.getAttribute('src')
      const width = await browser.evaluate(async url => {
        const preview = new Image()
        preview.src = url ?? ''
        await preview.decode()
        return preview.naturalWidth
      }, src)

      expect(src?.endsWith('/preview')).toBe(true)
      expect(width).toBe(600)
    },
  )

  ownedTest(
    'prioritizes the first six gallery items',
    async ({ app, browser, ownedPaths }) => {
      const label = `Priority ${randomUUID()}`
      const items = Array.from({ length: 8 }, (_, index) => {
        const id = randomUUID()
        ownedPaths.push(`/items/${id}`)
        return {
          at: Date.now() - index,
          id,
          image: { height: 90, key: `items/${id}`, width: 120 },
          title: `${label} ${index + 1}`,
          type: 'image' as const,
        }
      })
      await seedItems(app, items)
      await browser.setViewport({ width: 390, height: 844 })

      await app.open(`/?q=${encodeURIComponent(label)}`)
      const priorities = await browser.evaluate(
        names => {
          const visible = [
            ...document.querySelectorAll<HTMLImageElement>('main img'),
          ].filter(image => image.getBoundingClientRect().width > 0)
          return names.map(name => {
            const image = visible.find(candidate => candidate.alt === name)
            return image ? image.getAttribute('fetchpriority') : 'missing'
          })
        },
        items.map(item => item.title),
      )

      expect(priorities).toEqual([
        'high',
        'high',
        'high',
        'high',
        'high',
        'high',
        null,
        null,
      ])
    },
  )
})
