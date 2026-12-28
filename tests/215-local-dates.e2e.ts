import { randomUUID } from 'node:crypto'
import { describe, test } from '@e2e-dev/web'
import { credentials, expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import { executeLocalSql } from './support/local-sql'

const timestamp = '2026-12-25T02:00:00.000Z'
const epoch = Date.parse(timestamp)
const localDay = 'Dec 24, 2026'
const timeSelector = `time[datetime="${timestamp}"]`

declare global {
  interface Window {
    dateHydrationWarnings: string[]
  }
}

const dateTest = test.extend<{ agentName: string; discardedTitle: string }>({
  agentName: async ({ app }, use) => {
    const id = `local-date-${randomUUID()}`
    const name = `Evening Date Agent ${id}`
    const email = credentials
      .user('owner')
      .username.trim()
      .toLowerCase()
      .replaceAll("'", "''")
    try {
      await executeLocalSql(
        app,
        `INSERT INTO oauthClient (id, clientId, name, redirectUris)
         VALUES ('${id}', '${id}', '${name}', '[]')`,
      )
      await executeLocalSql(
        app,
        `INSERT INTO oauthConsent (id, clientId, userId, scopes, createdAt, updatedAt)
         SELECT '${id}', '${id}', id, '["mcp:read"]',
                '2026-12-20T12:00:00.000Z', '2026-12-20T12:00:00.000Z'
         FROM user WHERE email = '${email}'`,
      )
      await executeLocalSql(
        app,
        `INSERT INTO mcp_agent_usage VALUES ('${id}', ${epoch}, ${epoch})`,
      )
      await use(name)
    } finally {
      try {
        await executeLocalSql(
          app,
          `DELETE FROM mcp_agent_usage WHERE consent_id = '${id}'`,
        )
      } finally {
        await executeLocalSql(app, `DELETE FROM oauthClient WHERE id = '${id}'`)
      }
    }
  },
  discardedTitle: async ({ app }, use) => {
    const id = randomUUID()
    const url = `https://example.com/evening-date/${id}`
    const title = `Evening Date Reference ${id}`
    try {
      await executeLocalSql(
        app,
        `INSERT INTO discards (source_url, title, source_host, discarded_at)
         VALUES ('${url}', '${title}', 'example.com', ${epoch})`,
      )
      await use(title)
    } finally {
      await executeLocalSql(
        app,
        `DELETE FROM discards WHERE source_url = '${url}'`,
      )
    }
  },
})

describe('Local dates in Settings and Discarded', { session: 'owner' }, () => {
  dateTest.beforeEach(async ({ browser }) => {
    // The CI runner's zone varies. Pin the browser's default date formatting,
    // while preserving explicit time zones and the actual timestamp.
    await browser.addInitScript(() => {
      const formatDate = Date.prototype.toLocaleDateString
      Date.prototype.toLocaleDateString = function (
        this: Date,
        locales?: Intl.LocalesArgument,
        options?: Intl.DateTimeFormatOptions,
      ) {
        return formatDate.call(this, locales, {
          timeZone: 'America/Monterrey',
          ...options,
        })
      }
    })
  })

  dateTest(
    'shows the local evening date in Settings',
    async ({ agentName, app, browser }) => {
      await app.open('/settings')

      const row = `li:has(button[aria-label="Disconnect ${agentName}"])`
      const selector = `${row} ${timeSelector}`
      await waitForHydration(browser, selector)
      await expect(browser.locator(selector)).toHaveText(localDay)
    },
  )

  dateTest(
    'shows the local evening date in Discarded',
    async ({ app, browser, discardedTitle }) => {
      await app.open('/inbox/discarded')

      const row = `li:has(button[aria-label="Forget ${discardedTitle}"])`
      const selector = `${row} ${timeSelector}`
      await waitForHydration(browser, selector)
      await expect(browser.locator(selector)).toHaveText(localDay)
    },
  )

  for (const path of ['/settings', '/inbox/discarded']) {
    dateTest(
      `keeps the exact ISO timestamp and hydrates without warnings on ${path}`,
      async ({ agentName, app, browser, discardedTitle }) => {
        const row =
          path === '/settings'
            ? `li:has(button[aria-label="Disconnect ${agentName}"])`
            : `li:has(button[aria-label="Forget ${discardedTitle}"])`
        const selector = `${row} ${timeSelector}`
        await browser.addInitScript(() => {
          const warnings: string[] = []
          window.dateHydrationWarnings = warnings
          for (const level of ['warn', 'error'] as const) {
            const log = console[level]
            console[level] = (...args: unknown[]) => {
              warnings.push(args.map(String).join(' '))
              log(...args)
            }
          }
          window.addEventListener('error', event =>
            warnings.push(event.message),
          )
        })
        await app.open('/')
        const serverTime = await browser.evaluate(
          async ({ route, query }) => {
            const response = await fetch(route)
            const html = new DOMParser().parseFromString(
              await response.text(),
              'text/html',
            )
            const time = html.querySelector(query)
            return {
              datetime: time?.getAttribute('datetime') ?? null,
              status: response.status,
              text: time?.textContent ?? null,
            }
          },
          { query: selector, route: path },
        )

        await app.open(path)
        await waitForHydration(browser, selector)

        expect(serverTime).toEqual({
          datetime: timestamp,
          status: 200,
          text: '',
        })
        const time = browser.locator(selector)
        await expect(time).toHaveText(localDay)
        await expect(time).toHaveAttribute('datetime', timestamp)
        const warnings = await browser.evaluate(
          () => window.dateHydrationWarnings,
        )
        expect(warnings).toEqual([])
      },
    )
  }
})
