import { screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getAgents } from '@/lib/mcp/agents-server'
import { Route as RootRoute } from '@/routes/__root'
import { Route as SettingsRoute } from '@/routes/settings'
import { createAppRouter, hydrateRouter, stubBootstrap } from '@/test/router'

vi.mock('@/lib/request-origin', () => ({
  getRequestOrigin: () => 'https://taste.example',
}))

afterEach(() => {
  vi.unstubAllEnvs()
})

it("shows evening dates in the viewer's time zone after hydrating", async () => {
  const consoleError = vi.spyOn(console, 'error')
  stubBootstrap({
    owner: { email: 'owner@example.com', image: null, name: 'Owner' },
  })
  vi.mocked(getAgents).mockResolvedValue([
    {
      approvedAt: Date.UTC(2026, 11, 24, 2),
      id: 'consent-a',
      lastUsedAt: Date.UTC(2026, 11, 25, 2),
      name: 'Codex',
    },
  ])
  vi.stubEnv('TZ', 'UTC')
  const { errors } = await hydrateRouter(
    () =>
      createAppRouter({
        root: { beforeLoad: RootRoute.options.beforeLoad },
        routes: { '/settings': SettingsRoute.options },
        url: '/settings',
      }),
    html => {
      // The server cannot know the local day, so it must not show one.
      expect(
        Array.from(html.querySelectorAll('time'), time => [
          time.dateTime,
          time.textContent,
        ]),
      ).toEqual([
        ['2026-12-24T02:00:00.000Z', ''],
        ['2026-12-25T02:00:00.000Z', ''],
      ])
      vi.stubEnv('TZ', 'America/Monterrey')
    },
  )

  const agents = within(screen.getByRole('list', { name: 'Connected agents' }))
  expect(agents.getByText('Dec 23, 2026').getAttribute('datetime')).toBe(
    '2026-12-24T02:00:00.000Z',
  )
  expect(agents.getByText('Dec 24, 2026').getAttribute('datetime')).toBe(
    '2026-12-25T02:00:00.000Z',
  )
  expect(errors).toEqual([])
  expect(consoleError).not.toHaveBeenCalled()
})
