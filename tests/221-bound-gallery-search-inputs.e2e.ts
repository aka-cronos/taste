import { randomUUID } from 'node:crypto'
import type { WebApp } from '@e2e-dev/web'
import { describe, test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { z } from 'zod'
import { waitForHydration } from './support/hydration'
import { executeLocalSql } from './support/local-sql'
import { seedItems } from './support/seed-items'

const removePrefix = (app: WebApp, prefix: string) =>
  executeLocalSql(
    app,
    `DELETE FROM items WHERE id GLOB '${prefix}*';
    DELETE FROM tags WHERE normalized_name GLOB '${prefix}*';`,
  )

const tagItem = (app: WebApp, itemId: string, tag: string) =>
  executeLocalSql(
    app,
    `INSERT INTO tags (name, normalized_name) VALUES ('${tag}', '${tag}');
    INSERT INTO item_tags (item_id, tag_id) SELECT '${itemId}', id FROM tags WHERE normalized_name = '${tag}';`,
  )

describe('Public gallery input bounds (#221)', () => {
  test('bounds oversized gallery search q to 200 characters while keeping URL navigation resilient', async ({
    app,
    screen,
  }) => {
    const prefix = `b221q${randomUUID().replaceAll('-', '').slice(0, 10)}`
    const title = `Bounded search ${prefix}`
    const token = `tok${prefix}`
    const overlongQ = `${token}${' '.repeat(200 - token.length)}zzznomatch`

    try {
      await seedItems(app, [{ id: `${prefix}-01`, note: token, title }])

      await app.open(`/?q=${encodeURIComponent(overlongQ)}`)

      await expect(screen.getByRole('searchbox', 'Search')).toHaveValue(token)
      await expect(screen.getByRole('link', title)).toBeVisible()
    } finally {
      await removePrefix(app, prefix)
    }
  })

  test('drops tags over 100 characters and caps gallery tags at 20 while keeping URL navigation resilient', async ({
    app,
    screen,
  }) => {
    const prefix = `b221t${randomUUID().replaceAll('-', '').slice(0, 10)}`
    const itemId = `${prefix}-01`
    const title = `Bounded tags ${prefix}`
    const keepTag = `${prefix}-keep`
    const overlongTag = 'x'.repeat(101)
    const twentyOneTags = Array.from(
      { length: 21 },
      (_, index) => `${prefix}-${String(index + 1).padStart(2, '0')}`,
    )

    try {
      await seedItems(app, [{ id: itemId, note: title, title }])
      await tagItem(app, itemId, keepTag)

      await app.open(
        `/?tags=${encodeURIComponent(JSON.stringify([keepTag, overlongTag]))}`,
      )

      await expect(screen.getByRole('link', title)).toBeVisible()
      await expect(
        screen.getByRole('button', `Remove ${keepTag}`),
      ).toBeVisible()
      await expect(
        screen.getByRole('button', `Remove ${overlongTag}`),
      ).toBeHidden()

      await app.open(
        `/?tags=${encodeURIComponent(JSON.stringify(twentyOneTags))}`,
      )

      await expect(
        screen.getByRole('button', `Remove ${twentyOneTags[0]}`),
      ).toBeVisible()
      await expect(
        screen.getByRole('button', `Remove ${twentyOneTags[19]}`),
      ).toBeVisible()
      await expect(
        screen.getByRole('button', `Remove ${twentyOneTags[20]}`),
      ).toBeHidden()
    } finally {
      await removePrefix(app, prefix)
    }
  })

  test('deduplicates FTS5 search words case-insensitively and caps them at 20 unique tokens', async ({
    app,
    screen,
  }) => {
    const prefix = `f${randomUUID().replaceAll('-', '').slice(0, 3)}`
    const words = Array.from(
      { length: 21 },
      (_, index) => `${prefix}w${String(index + 1).padStart(2, '0')}`,
    )
    const title20 = `FTS 20 words ${prefix}`
    const title19 = `FTS 19 words ${prefix}`
    const [firstWord = ''] = words
    // 22 tokens total (21 unique because word 0 repeats in uppercase), ~175 chars (under 200).
    const query = [
      firstWord,
      firstWord.toUpperCase(),
      ...words.slice(1, 20),
      words[20],
    ].join(' ')

    try {
      await seedItems(app, [
        {
          id: `${prefix}-20`,
          note: words.slice(0, 20).join(' '),
          title: title20,
        },
        {
          id: `${prefix}-19`,
          note: words.slice(0, 19).join(' '),
          title: title19,
        },
      ])

      await app.open(`/?q=${encodeURIComponent(query)}`)

      // Word 21 is dropped (cap at 20 unique words) so item20 matches,
      // while word 0 deduplicated case-insensitively so word 20 still filters out item19.
      await expect(screen.getByRole('link', title20)).toBeVisible()
      await expect(screen.getByRole('link', title19)).toBeHidden()
    } finally {
      await removePrefix(app, prefix)
    }
  })

  test('ignores listGallery cursors over 512 characters and falls back to the first page', async ({
    app,
    browser,
    screen,
  }) => {
    const prefix = `b221c${randomUUID().replaceAll('-', '').slice(0, 10)}`
    const title = `Bounded cursor ${prefix}`

    try {
      await seedItems(app, [
        {
          at: Date.now() + 60_000,
          id: `${prefix}-01`,
          note: title,
          title,
        },
      ])

      await app.open('/')
      await waitForHydration(browser, '#gallery-search')
      const [req] = await Promise.all([
        browser.waitForRequest(request => {
          const url = new URL(request.url)
          return (
            url.pathname.includes('_serverFn') &&
            (url.searchParams.get('payload')?.includes(prefix) ?? false)
          )
        }),
        (async () => {
          await screen.getByRole('searchbox', 'Search').fill(prefix)
          await screen.getByRole('searchbox', 'Search').press('Enter')
        })(),
      ])

      const fnUrl = new URL(req.url)
      const rawPayload = fnUrl.searchParams.get('payload')
      expect(rawPayload).toBeTruthy()
      const payloadSchema = z.object({
        f: z.number(),
        m: z.array(z.unknown()),
        t: z.object({
          i: z.number(),
          o: z.number(),
          p: z.object({
            k: z.array(z.string()),
            v: z.tuple([
              z.object({
                i: z.number(),
                o: z.number(),
                p: z.object({
                  k: z.array(z.string()),
                  v: z.tuple([z.object({ s: z.string(), t: z.number() })]),
                }),
                t: z.number(),
              }),
            ]),
          }),
          t: z.number(),
        }),
      })
      const template = payloadSchema.parse(JSON.parse(rawPayload ?? '{}'))

      const callWithCursor = async (cursor: string) => {
        const envelope = structuredClone(template)
        envelope.t.p.v[0].p.k = ['cursor']
        envelope.t.p.v[0].p.v[0].s = cursor
        const path = `${fnUrl.pathname}?payload=${encodeURIComponent(JSON.stringify(envelope))}`
        return await browser.evaluate(
          async ({ requestPath, expectedTitle }) => {
            const response = await fetch(requestPath, {
              headers: {
                accept: 'application/json',
                'x-tsr-serverFn': 'true',
              },
            })
            const text = await response.text()
            return {
              hasItem: text.includes(expectedTitle),
              status: response.status,
            }
          },
          { expectedTitle: title, requestPath: path },
        )
      }

      const atLimit = await callWithCursor(`0.${'a'.repeat(510)}`)
      const overLimit = await callWithCursor(`0.${'a'.repeat(511)}`)

      expect(atLimit).toEqual({ hasItem: false, status: 200 })
      expect(overLimit).toEqual({ hasItem: true, status: 200 })
    } finally {
      await removePrefix(app, prefix)
    }
  })

  test('rejects oversized item IDs cleanly while normal gallery search and item view keep working', async ({
    app,
    browser,
    screen,
  }) => {
    const prefix = `b221i${randomUUID().replaceAll('-', '').slice(0, 10)}`
    const title = `Normal item ${prefix}`
    const note = `Note body for ${prefix}`

    try {
      await seedItems(app, [{ id: `${prefix}-01`, note, title }])

      await app.open(`/items/${'a'.repeat(201)}`)
      await expect(screen.getByText('Item not found')).toBeVisible()
      await expect(
        screen.getByRole('link', 'Back to the gallery'),
      ).toBeVisible()

      await app.open('/')
      await waitForHydration(browser, '#gallery-search')
      await screen.getByRole('searchbox', 'Search').fill(prefix)
      await screen.getByRole('searchbox', 'Search').press('Enter')
      await expect(screen.getByRole('link', title)).toBeVisible()

      await screen.getByRole('link', title).tap()
      await expect(screen.getByRole('heading', title)).toBeVisible()
      await expect(
        screen.getByRole('dialog', title).getByText(note),
      ).toBeVisible()
    } finally {
      await removePrefix(app, prefix)
    }
  })
})
