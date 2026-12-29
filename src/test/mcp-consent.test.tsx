import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { authClient } from '@/lib/auth/client'
import { Route } from '@/routes/mcp_.authorize'
import { componentOf, hydrateWithRouter } from '@/test/router'

const state = vi.hoisted(() => ({ searchStr: '' }))
vi.mock('@tanstack/react-router', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useLocation: () => state.searchStr,
}))
vi.mock('@/lib/auth/use-owner', () => ({ useOwner: () => ({ name: 'Owner' }) }))
vi.mock('@/lib/auth/client', () => ({
  authClient: { oauth2: { consent: vi.fn() } },
}))
const Component = componentOf(Route)
beforeEach(() => {
  vi.mocked(authClient.oauth2.consent).mockReset()
})
afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})

it.each([
  [
    'mcp:read',
    'Allow read access',
    'Allow your MCP client to search and read your references, including your private inbox, and your taste profile (published and recently discarded memories). It cannot edit, publish or delete anything.',
  ],
  [
    'mcp:read mcp:write',
    'Allow read and write access',
    'Allow your MCP client to search and read your references, including your private inbox, and your taste profile (published and recently discarded memories). It can also save references and propose memories to your inbox, and edit metadata. It cannot publish or delete anything.',
  ],
])('describes consent for %s', (scope, button, description) => {
  state.searchStr = `?client_id=Test+MCP&sig=test&scope=${encodeURIComponent(scope)}`
  render(<Component />)
  expect(screen.getByRole('button', { name: button })).toBeTruthy()
  expect(screen.getByText(description)).toBeTruthy()
})

it('ignores a click on Allow before hydration, then sends consent once', async () => {
  state.searchStr = '?client_id=Test+MCP&sig=test&scope=mcp%3Aread'
  let finish!: (value: unknown) => void
  vi.mocked(authClient.oauth2.consent).mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  const nativeSubmit = vi.fn((event: Event) => event.preventDefault())
  const { errors } = await hydrateWithRouter(<Component />, container => {
    container.addEventListener('submit', nativeSubmit)
    const allow = screen.getByRole('button', { name: 'Allow read access' })
    expect(allow.matches(':disabled')).toBe(true)
    allow.click()
    expect(nativeSubmit).not.toHaveBeenCalled()
    container.removeEventListener('submit', nativeSubmit)
  })
  expect(errors).toEqual([])

  const allow = screen.getByRole('button', { name: 'Allow read access' })
  expect(allow.matches(':disabled')).toBe(false)
  fireEvent.click(allow)
  const busy = await screen.findByRole('button', { name: 'Saving…' })
  expect(busy.matches(':disabled')).toBe(true)
  fireEvent.click(busy)
  await act(() => finish({ data: null, error: { message: 'No' } }))
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toContain(
      'Authorization failed.',
    ),
  )
  expect(authClient.oauth2.consent).toHaveBeenCalledExactlyOnceWith({
    accept: true,
  })
})
