import type { RouterHistory } from '@tanstack/react-router'
import { createBrowserHistory } from '@tanstack/react-router'
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authClient } from '@/lib/auth/client'
import { bootstrapKey } from '@/lib/bootstrap-query'
import type { GalleryItem } from '@/lib/items/model'
import { listGallery, listGalleryTags } from '@/lib/items/server'
import type { ConnectedAgent } from '@/lib/mcp/agents'
import { disconnectAgent, getAgents } from '@/lib/mcp/agents-server'
import { Route as RootRoute } from '@/routes/__root'
import { Route as GalleryRoute } from '@/routes/index'
import { Route as SettingsRoute } from '@/routes/settings'
import { stubClipboard } from '@/test/dom'
import { renderAppRoute, stubBootstrap } from '@/test/router'

vi.mock('sonner', () => ({
  Toaster: () => null,
  toast: { error: vi.fn(), success: vi.fn() },
}))
vi.mock('@/lib/auth/client', () => ({
  authClient: { signIn: { social: vi.fn() }, signOut: vi.fn() },
}))
vi.mock('@/lib/collections/server', async () =>
  (await import('@/test/collections-server')).createCollectionsServerFake(),
)
vi.mock('@/lib/items/add', () => ({ addManualItem: vi.fn() }))
vi.mock('@/lib/items/server', () => ({
  getGalleryItem: vi.fn(),
  listGallery: vi.fn(),
  listGalleryTags: vi.fn(),
}))
vi.mock('@/lib/items/inbox-server', () => ({
  deleteInbox: vi.fn(),
  discardInbox: vi.fn(),
  publishInbox: vi.fn(),
}))
vi.mock('@/lib/items/manage-server', () => ({
  changeItemVisibility: vi.fn(),
  getOwnerItem: vi.fn(),
  getOwnerTags: () => Promise.resolve([]),
  permanentlyDeleteItem: vi.fn(),
  saveItemEdits: vi.fn(),
}))
vi.mock('@/lib/request-origin', () => ({
  getRequestOrigin: () => 'https://taste.example',
}))

const APPROVED = Date.UTC(2026, 0, 2)
const USED = Date.UTC(2026, 0, 5)
const pending: ConnectedAgent = {
  approvedAt: APPROVED,
  id: 'consent-a',
  lastUsedAt: null,
  name: 'Claude',
}
const connected: ConnectedAgent = {
  approvedAt: APPROVED,
  id: 'consent-b',
  lastUsedAt: USED,
  name: 'Codex',
}

const owner = { email: 'owner@example.com', image: null, name: 'Owner' }
const note: GalleryItem = {
  credit: null,
  description: 'On restraint',
  id: 'nte',
  image: null,
  media: [],
  note: 'Fewer colors, more contrast.',
  publishedAt: 1,
  sourceUrl: null,
  tags: [],
  title: 'Restraint',
  type: 'note',
}

let agents: ConnectedAgent[]
let history: RouterHistory | undefined

beforeEach(() => {
  vi.clearAllMocks()
  agents = []
  vi.mocked(getAgents).mockImplementation(() => Promise.resolve(agents))
  vi.mocked(listGallery).mockResolvedValue({ items: [], nextCursor: null })
  vi.mocked(listGalleryTags).mockResolvedValue([])
})
afterEach(() => {
  cleanup()
  history?.destroy()
})

/** Accepts the next sign-out; the server then sees a visitor. */
function acceptSignOut() {
  vi.mocked(authClient.signOut).mockImplementationOnce(() => {
    stubBootstrap({ owner: null })
    return Promise.resolve({ data: { success: true }, error: null })
  })
}

/** Holds the next sign-out open until the returned function accepts it. */
function holdSignOut() {
  let accept: (() => void) | undefined
  vi.mocked(authClient.signOut).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        accept = () => {
          stubBootstrap({ owner: null })
          resolve({ data: { success: true }, error: null })
        }
      }),
  )
  return () => accept?.()
}

async function openApp(url = '/', signedIn = true) {
  stubBootstrap({
    owner: signedIn ? owner : null,
  })
  window.history.replaceState(null, '', url)
  history = createBrowserHistory()
  const { router } = await renderAppRoute({
    history,
    root: {
      beforeLoad: RootRoute.options.beforeLoad,
      component: RootRoute.options.component,
      validateSearch: RootRoute.options.validateSearch,
    },
    routes: { '/': GalleryRoute.options, '/settings': SettingsRoute.options },
  })
  return router
}

const drawer = () => screen.findByRole('dialog', { name: 'Settings' })

describe('Settings', () => {
  it('opens from the header over the current page, with its own URL', async () => {
    const router = await openApp('/?q=poster')
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    const panel = await drawer()
    expect(within(panel).getByRole('heading', { name: 'Agents' })).toBeTruthy()
    expect(window.location.pathname + window.location.search).toBe('/settings')
    expect(router.state.location.pathname).toBe('/')
    expect(router.state.location.search).toEqual({
      q: 'poster',
      settings: true,
    })

    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(window.location.pathname + window.location.search).toBe('/?q=poster')
  })

  it('shows the same content as a page at /settings', async () => {
    agents = [connected]
    await openApp('/settings')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Settings' }),
    ).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Connected agents' })).toBeTruthy()
    expect(screen.getByLabelText('MCP URL')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    // Memories have their own page.
    expect(
      screen
        .getAllByRole('heading', { level: 2 })
        .map(({ textContent }) => textContent),
    ).toEqual(['Account', 'Agents', 'Feedback'])
  })

  it.each(['/settings', '/?settings=true'])(
    'shows visitors nothing at %s',
    async url => {
      await openApp(url, false)
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
      expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull()
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.queryByText('Agents')).toBeNull()
      expect(getAgents).not.toHaveBeenCalled()
    },
  )

  it('signs out from the drawer and returns to the page under it', async () => {
    acceptSignOut()
    const router = await openApp('/?q=poster')
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    const account = within(await drawer()).getByRole('region', {
      name: 'Account',
    })
    expect(within(account).getByText('owner@example.com')).toBeTruthy()
    const entries = window.history.length
    fireEvent.click(within(account).getByRole('button', { name: 'Sign out' }))

    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy()
    await waitFor(() =>
      expect(window.location.pathname + window.location.search).toBe(
        '/?q=poster',
      ),
    )
    expect(router.state.location.search).toEqual({ q: 'poster' })
    expect(screen.queryByRole('dialog')).toBeNull()
    // Back does not lead to the closed Settings.
    expect(window.history.length).toBe(entries)
  })

  it('takes its URL away when a 401 ends the session, keeping the page under it', async () => {
    agents = [connected]
    const router = await openApp('/?q=poster&type=image')
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    const panel = within(await drawer())
    fireEvent.click(
      await panel.findByRole('button', { name: 'Disconnect Codex' }),
    )
    const confirm = within(await screen.findByRole('alertdialog'))
    const entries = window.history.length
    vi.mocked(disconnectAgent).mockImplementationOnce(() => {
      stubBootstrap({ owner: null })
      return Promise.reject(new Response('Sign in.', { status: 401 }))
    })
    fireEvent.click(confirm.getByRole('button', { name: 'Disconnect' }))

    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy()
    await waitFor(() =>
      expect(window.location.pathname + window.location.search).toBe(
        '/?q=poster&type=image',
      ),
    )
    expect(router.state.location.search).toEqual({ q: 'poster', type: 'image' })
    expect(screen.queryByRole('dialog')).toBeNull()
    // Back does not lead to the closed Settings.
    expect(window.history.length).toBe(entries)
  })

  it('takes its URL away from a history entry left by an ended session', async () => {
    const router = await openApp('/?q=poster')
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    fireEvent.click(
      within(await drawer()).getByRole('button', { name: 'Close' }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // The session ends on the page, with the Settings entry one step back.
    stubBootstrap({ owner: null })
    await act(() => router.options.context.queryClient.invalidateQueries())
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy()

    act(() => window.history.back())
    await waitFor(() => expect(window.location.pathname).toBe('/'))
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: 'poster' }),
    )
    expect(window.location.search).toBe('?q=poster')
  })

  it.each([
    ['/?q=poster&settings=true', '/?q=poster'],
    ['/settings?settings=true', '/settings'],
  ])('sends visitors from %s to %s', async (url, host) => {
    const router = await openApp(url, false)
    await waitFor(() => expect(router.state.location.href).toBe(host))
    expect(window.location.pathname + window.location.search).toBe(host)
    expect(getAgents).not.toHaveBeenCalled()
  })

  it('stays open when another owner takes over the session', async () => {
    const router = await openApp('/?q=poster')
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    await drawer()
    stubBootstrap({
      owner: { email: 'next@example.com', image: null, name: 'Next' },
    })
    await act(() => router.options.context.queryClient.invalidateQueries())

    expect(
      await within(await drawer()).findByText('next@example.com'),
    ).toBeTruthy()
    expect(router.state.location.search).toEqual({
      q: 'poster',
      settings: true,
    })
    expect(window.location.pathname).toBe('/settings')
  })

  it.each([
    { name: 'closes for a visitor', owner: null, settings: {} },
    {
      name: 'stays open for an owner who signed in elsewhere',
      owner,
      settings: { settings: true },
    },
  ])(
    '$name, over an item already on screen',
    async ({ owner: current, settings }) => {
      vi.mocked(listGallery).mockResolvedValue({
        items: [note],
        nextCursor: null,
      })
      const router = await openApp('/', false)
      router.options.context.queryClient.setQueryData(
        bootstrapKey,
        bootstrap => bootstrap,
        // Old enough for the next navigation to ask who is signed in.
        { updatedAt: 1 },
      )
      stubBootstrap({ owner: current })
      await act(() =>
        router.navigate({ search: { item: note.id, settings: true }, to: '.' }),
      )
      await waitFor(() =>
        expect(router.state.location.search).toEqual({
          item: note.id,
          ...settings,
        }),
      )
    },
  )

  it('leaves a Settings reopened while signing out', async () => {
    const finishSignOut = holdSignOut()
    const router = await openApp('/?q=poster')
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    const panel = within(await drawer())
    fireEvent.click(panel.getByRole('button', { name: 'Sign out' }))
    fireEvent.click(panel.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    await drawer()
    const entries = window.history.length
    finishSignOut()

    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy()
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ q: 'poster' }),
    )
    expect(window.location.pathname + window.location.search).toBe('/?q=poster')
    expect(window.history.length).toBe(entries)
  })

  it('stays on the page when Settings closed while signing out', async () => {
    const finishSignOut = holdSignOut()
    const router = await openApp('/?q=poster')
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    const panel = within(await drawer())
    fireEvent.click(panel.getByRole('button', { name: 'Sign out' }))
    fireEvent.click(panel.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const navigate = vi.spyOn(router, 'navigate')
    finishSignOut()

    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: 'Sign in' })
          .hasAttribute('disabled'),
      ).toBe(false),
    )
    expect(navigate).not.toHaveBeenCalled()
    expect(window.location.pathname + window.location.search).toBe('/?q=poster')
  })

  it('signs out from the Settings page, which visitors cannot see', async () => {
    acceptSignOut()
    await openApp('/settings')
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
    expect(
      await screen.findByRole('heading', { name: 'Page not found' }),
    ).toBeTruthy()
    expect(screen.queryByText('owner@example.com')).toBeNull()
  })

  it('stays open when signing out fails', async () => {
    vi.mocked(authClient.signOut).mockRejectedValueOnce(new Error('Offline'))
    await openApp('/')
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    const panel = await drawer()
    const button = within(panel).getByRole('button', { name: 'Sign out' })
    fireEvent.click(button)
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Could not sign out. Please try again.',
      ),
    )
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
    expect(window.location.pathname).toBe('/settings')
  })

  it.each([
    [
      'Report on GitHub',
      'https://github.com/aka-cronos/taste/issues/new?template=feedback.yml',
    ],
    ['Message on X', 'https://x.com/akacronos'],
  ])('offers "%s" as feedback, in a new tab', async (name, href) => {
    await openApp('/settings')
    const feedback = await screen.findByRole('region', { name: 'Feedback' })
    const link = within(feedback).getByRole('link', { name })
    expect(link.getAttribute('href')).toBe(href)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('explains how to connect the first agent and copies the URL', async () => {
    const writeText = stubClipboard()
    await openApp('/settings')
    expect(await screen.findByText('No agents connected yet.')).toBeTruthy()
    for (const client of ['Claude', 'ChatGPT', 'Codex']) {
      expect(screen.getByText(client)).toBeTruthy()
    }
    expect(screen.getByLabelText<HTMLInputElement>('MCP URL').value).toBe(
      'https://taste.example/mcp',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Copy MCP URL' }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('MCP URL copied.'),
    )
    expect(writeText).toHaveBeenCalledWith('https://taste.example/mcp')
  })

  it('tells pending agents from connected ones', async () => {
    agents = [pending, connected]
    await openApp('/settings')
    const [first, second] = await screen.findAllByRole('listitem')
    expect(first?.textContent).toContain('ClaudePending')
    expect(first?.textContent).toContain('Approved Jan 2, 2026')
    expect(first?.textContent).not.toContain('Last used')
    expect(second?.textContent).toContain('CodexConnected')
    expect(second?.textContent).toContain('Last used Jan 5, 2026')
  })

  it('disconnects one agent only after confirming', async () => {
    agents = [pending, connected]
    vi.mocked(disconnectAgent).mockImplementation(() => {
      agents = [connected]
      return Promise.resolve(undefined)
    })
    await openApp('/settings')
    fireEvent.click(
      await screen.findByRole('button', { name: 'Disconnect Claude' }),
    )
    const dialog = await screen.findByRole('alertdialog')
    expect(disconnectAgent).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }))
    await waitFor(() => expect(screen.queryByText('Pending')).toBeNull())
    expect(disconnectAgent).toHaveBeenCalledExactlyOnceWith({
      data: { id: 'consent-a' },
    })
    expect(toast.success).toHaveBeenCalledWith('Claude disconnected.')
    expect(screen.getByText('Connected')).toBeTruthy()
  })

  it('returns the focus to the button when the owner cancels', async () => {
    agents = [pending]
    await openApp('/settings')
    const opener = await screen.findByRole('button', {
      name: 'Disconnect Claude',
    })
    opener.focus()
    fireEvent.click(opener)
    const dialog = await screen.findByRole('alertdialog')
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(document.activeElement).toBe(opener))
    expect(disconnectAgent).not.toHaveBeenCalled()
  })

  it('closes the confirmation even when the list cannot be refreshed', async () => {
    agents = [pending]
    vi.mocked(disconnectAgent).mockImplementation(() => {
      vi.mocked(getAgents).mockRejectedValue(new Error('Offline'))
      return Promise.resolve(undefined)
    })
    await openApp('/settings')
    fireEvent.click(
      await screen.findByRole('button', { name: 'Disconnect Claude' }),
    )
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(screen.getByText('Pending')).toBeTruthy()
  })

  it('keeps the agent and says so when disconnecting fails', async () => {
    agents = [pending]
    vi.mocked(disconnectAgent).mockRejectedValue(new Error('Offline'))
    await openApp('/settings')
    fireEvent.click(
      await screen.findByRole('button', { name: 'Disconnect Claude' }),
    )
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }))
    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      'Could not disconnect the agent.',
    )
    expect(screen.getByText('Pending')).toBeTruthy()
  })
})
