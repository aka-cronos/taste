import type { QueryClient } from '@tanstack/react-query'
import type { RouterHistory } from '@tanstack/react-router'
import {
  createBrowserHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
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
import { z } from 'zod'
import { authClient } from '@/lib/auth/client'
import type { GalleryItem } from '@/lib/items/model'
import { listGallery, listGalleryTags } from '@/lib/items/server'
import type { ConnectedAgent } from '@/lib/mcp/agents'
import { disconnectAgent, getAgents } from '@/lib/mcp/agents-server'
import type { Memory } from '@/lib/memories/model'
import { editMemorySchema, memoryDraftSchema } from '@/lib/memories/model'
import {
  createMemory,
  deleteMemories,
  editMemory,
  listMemories,
  listMemoryEvidence,
} from '@/lib/memories/server'
import { createQueryClient } from '@/lib/query-client'
import { Route as RootRoute } from '@/routes/__root'
import { Route as GalleryRoute } from '@/routes/index'
import { Route as SettingsRoute } from '@/routes/settings'
import { renderRouter, stubBootstrap } from '@/test/router'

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
window.scrollTo = () => undefined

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
    owner: signedIn
      ? { email: 'owner@example.com', image: null, name: 'Owner' }
      : null,
  })
  window.history.replaceState(null, '', url)
  history = createBrowserHistory()
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    beforeLoad: RootRoute.options.beforeLoad,
    component: RootRoute.options.component,
    validateSearch: RootRoute.options.validateSearch,
  })
  const queryClient = createQueryClient(() => router)
  const router = createRouter({
    context: { queryClient },
    history,
    routeTree: root.addChildren([
      createRoute({
        ...GalleryRoute.options,
        getParentRoute: () => root,
        path: '/',
      }),
      createRoute({
        ...SettingsRoute.options,
        getParentRoute: () => root,
        path: '/settings',
      }),
      createRoute({
        component: () => <h1>Item page</h1>,
        getParentRoute: () => root,
        path: '/items/$id',
      }),
    ]),
  })
  setupRouterSsrQueryIntegration({ queryClient, router })
  await renderRouter(router)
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
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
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
    vi.unstubAllGlobals()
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

const EMPTY_PROFILE = /Agents propose memories as they curate/u

describe('Taste profile', () => {
  const WARM = 'Warm palettes'
  let profile: Memory[]

  function item(id: string, title: string): GalleryItem {
    return {
      credit: null,
      description: '',
      id,
      image: null,
      media: [],
      note: title,
      publishedAt: 1,
      sourceUrl: null,
      tags: [],
      title,
      type: 'note',
    }
  }
  function published(id: string, text: string, evidence: string[]): Memory {
    return {
      createdAt: 1,
      evidence,
      id,
      origin: 'manual',
      publishedAt: 1,
      status: 'published',
      text,
      updatedAt: 1,
    }
  }

  beforeEach(() => {
    profile = [published('warm', WARM, ['poster'])]
    vi.mocked(listMemories).mockImplementation(() => Promise.resolve(profile))
    vi.mocked(listMemoryEvidence).mockResolvedValue([
      { id: 'poster', image: null, label: 'Poster', type: 'note' },
      { id: 'type', image: null, label: 'Type specimen', type: 'note' },
    ])
    vi.mocked(listGallery).mockResolvedValue({
      items: [item('poster', 'Poster'), item('type', 'Type specimen')],
      nextCursor: null,
    })
    vi.mocked(createMemory).mockImplementation(options => {
      const { evidence, text } = memoryDraftSchema.parse(options?.data)
      const memory = published('new', text, evidence)
      profile = [memory, ...profile]
      return Promise.resolve(memory)
    })
    vi.mocked(editMemory).mockImplementation(options => {
      const { evidence, id, text } = editMemorySchema.parse(options?.data)
      const memory = published(id, text, evidence)
      profile = profile.map(other => (other.id === id ? memory : other))
      return Promise.resolve(memory)
    })
  })

  const section = async () =>
    within(await screen.findByRole('region', { name: 'Taste profile' }))
  const write = (text: string) =>
    fireEvent.change(screen.getByLabelText('Memory'), {
      target: { value: text },
    })
  const texts = async () =>
    within((await section()).getByRole('list', { name: 'Published memories' }))
      .getAllByRole('paragraph')
      .map(({ textContent }) => textContent)
  async function pick(name: string) {
    const picker = screen.getByLabelText('Evidence (optional)')
    act(() => picker.focus())
    fireEvent.change(picker, { target: { value: name } })
    fireEvent.keyDown(picker, { key: 'ArrowDown' })
    await waitFor(() =>
      expect(listGallery).toHaveBeenCalledWith(
        expect.objectContaining({ data: { q: name } }),
      ),
    )
    fireEvent.click(await screen.findByRole('option', { name }))
  }

  it('publishes a memory written by hand, with the evidence picked', async () => {
    await openApp('/settings')
    fireEvent.click(
      (await section()).getByRole('button', { name: 'Add memory' }),
    )
    write('Oversized type')
    await pick('Type specimen')
    fireEvent.click(screen.getByRole('button', { name: 'Save memory' }))
    await waitFor(() => expect(screen.queryByLabelText('Memory')).toBeNull())
    expect(createMemory).toHaveBeenCalledExactlyOnceWith({
      data: { evidence: ['type'], text: 'Oversized type' },
    })
    expect(await texts()).toEqual(['Oversized type', WARM])
    expect(toast.success).toHaveBeenCalledWith('Added to your taste profile.')
  })

  describe('with more matches than one page of the gallery', () => {
    const inputSchema = z.object({
      cursor: z.string().optional(),
      q: z.string().optional(),
    })
    const nextPageRequests = () =>
      vi
        .mocked(listGallery)
        .mock.calls.map(([options]) => inputSchema.parse(options?.data))
        .filter(({ cursor }) => cursor)
    const picker = () =>
      screen.getByLabelText<HTMLInputElement>('Evidence (optional)')
    const more = () => screen.findByRole('option', { name: 'Show more' })

    beforeEach(() => {
      vi.mocked(listGallery).mockImplementation(options => {
        const { cursor, q } = inputSchema.parse(options?.data)
        if (q !== 'poster') {
          return Promise.resolve({
            items: [item('type', 'Type specimen')],
            nextCursor: null,
          })
        }
        return Promise.resolve(
          cursor
            ? { items: [item('old', 'Old poster')], nextCursor: null }
            : { items: [item('poster', 'Poster')], nextCursor: 'page-2' },
        )
      })
    })

    async function search() {
      await openApp('/settings')
      fireEvent.click(
        (await section()).getByRole('button', { name: 'Add memory' }),
      )
      write('Oversized type')
      await pick('Type specimen')
      act(() => picker().focus())
      fireEvent.change(picker(), { target: { value: 'poster' } })
      fireEvent.keyDown(picker(), { key: 'ArrowDown' })
      await more()
    }

    it('reaches the next page by keyboard, keeping the search and the picks', async () => {
      await search()
      // The first option is highlighted when the list opens.
      fireEvent.keyDown(picker(), { key: 'ArrowDown' })
      await waitFor(async () =>
        expect(picker().getAttribute('aria-activedescendant')).toBe(
          (await more()).id,
        ),
      )
      fireEvent.keyDown(picker(), { key: 'Enter' })

      const old = await screen.findByRole('option', { name: 'Old poster' })
      expect(screen.getByRole('option', { name: 'Poster' })).toBeTruthy()
      expect(screen.queryByRole('option', { name: 'Show more' })).toBeNull()
      expect(picker().value).toBe('poster')
      // The open list hides the picks from assistive technology.
      expect(
        screen.getByRole('button', {
          hidden: true,
          name: 'Remove Type specimen',
        }),
      ).toBeTruthy()
      // The first new item takes the place, and the highlight, of the button.
      expect(picker().getAttribute('aria-activedescendant')).toBe(old.id)

      fireEvent.keyDown(picker(), { key: 'Enter' })
      await screen.findByRole('button', { name: 'Remove Old poster' })
      fireEvent.click(screen.getByRole('button', { name: 'Save memory' }))
      await waitFor(() =>
        expect(createMemory).toHaveBeenCalledExactlyOnceWith({
          data: { evidence: ['type', 'old'], text: 'Oversized type' },
        }),
      )
    })

    it('asks for a page once while it loads, and again after it fails', async () => {
      await search()
      let fail: (() => void) | undefined
      vi.mocked(listGallery).mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = () => reject(new Error('Offline'))
          }),
      )
      fireEvent.click(await more())
      fireEvent.click(await screen.findByRole('option', { name: 'Loading…' }))
      expect(nextPageRequests()).toEqual([{ cursor: 'page-2', q: 'poster' }])

      act(() => fail?.())
      expect((await screen.findByRole('alert')).textContent).toBe(
        'Could not load more items. Try again.',
      )
      expect(screen.getByRole('option', { name: 'Poster' })).toBeTruthy()
      expect(picker().value).toBe('poster')

      fireEvent.click(await more())
      expect(
        await screen.findByRole('option', { name: 'Old poster' }),
      ).toBeTruthy()
      expect(nextPageRequests()).toHaveLength(2)
      expect(screen.queryByRole('alert')).toBeNull()
    })
  })

  it('edits text and evidence in place', async () => {
    await openApp('/settings')
    fireEvent.click(
      (await section()).getByRole('button', { name: `Edit ${WARM}` }),
    )
    expect(screen.getByLabelText<HTMLTextAreaElement>('Memory').value).toBe(
      WARM,
    )
    write('Muted palettes')
    fireEvent.click(screen.getByRole('button', { name: 'Remove Poster' }))
    await pick('Type specimen')
    fireEvent.click(screen.getByRole('button', { name: 'Save memory' }))
    await waitFor(() => expect(screen.queryByLabelText('Memory')).toBeNull())
    expect(editMemory).toHaveBeenCalledExactlyOnceWith({
      data: { evidence: ['type'], id: 'warm', text: 'Muted palettes' },
    })
    expect(await texts()).toEqual(['Muted palettes'])
  })

  it('needs a text, and keeps the draft with the reason it was refused', async () => {
    const refusal = 'This memory is already in the taste profile.'
    vi.mocked(createMemory).mockResolvedValueOnce({
      fieldErrors: { text: refusal },
    })
    await openApp('/settings')
    fireEvent.click(
      (await section()).getByRole('button', { name: 'Add memory' }),
    )
    const save = screen.getByRole('button', { name: 'Save memory' })
    fireEvent.click(save)
    expect(await screen.findByText('Enter a text.')).toBeTruthy()
    expect(createMemory).not.toHaveBeenCalled()
    write(WARM)
    fireEvent.click(save)
    expect(await screen.findByText(refusal)).toBeTruthy()
    write('Warm palettes at night')
    fireEvent.click(save)
    await waitFor(() => expect(screen.queryByLabelText('Memory')).toBeNull())
    expect(createMemory).toHaveBeenCalledTimes(2)
  })

  it('keeps the draft when saving fails', async () => {
    vi.mocked(createMemory).mockRejectedValueOnce(new Error('Offline'))
    await openApp('/settings')
    fireEvent.click(
      (await section()).getByRole('button', { name: 'Add memory' }),
    )
    write('Oversized type')
    const save = screen.getByRole('button', { name: 'Save memory' })
    fireEvent.click(save)
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save the memory. Please try again.',
    )
    await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false))
    fireEvent.click(save)
    await waitFor(() => expect(screen.queryByLabelText('Memory')).toBeNull())
  })

  it('deletes a memory only after confirming', async () => {
    vi.mocked(deleteMemories).mockImplementation(() => {
      profile = []
      return Promise.resolve(1)
    })
    await openApp('/settings')
    fireEvent.click(
      (await section()).getByRole('button', { name: `Delete ${WARM}` }),
    )
    const dialog = within(await screen.findByRole('alertdialog'))
    expect(deleteMemories).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(EMPTY_PROFILE)).toBeTruthy()
    expect(deleteMemories).toHaveBeenCalledWith({ data: { ids: ['warm'] } })
  })

  it('opens an evidence item from the drawer, and Back returns to Settings', async () => {
    const router = await openApp('/?q=poster')
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    fireEvent.click(
      await within(await drawer()).findByRole('link', { name: 'Poster' }),
    )
    expect(
      await screen.findByRole('heading', { name: 'Item page' }),
    ).toBeTruthy()
    expect(window.location.pathname).toBe('/items/poster')
    expect(screen.queryByRole('dialog')).toBeNull()
    router.history.back()
    expect(await drawer()).toBeTruthy()
  })

  it('asks before closing Settings loses a draft', async () => {
    await openApp('/')
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    const panel = within(await drawer())
    fireEvent.click(await panel.findByRole('button', { name: 'Add memory' }))
    write('Oversized type')
    fireEvent.click(panel.getByRole('button', { name: 'Close' }))
    let dialog = within(
      await screen.findByRole('alertdialog', { name: 'Discard changes?' }),
    )
    fireEvent.click(dialog.getByRole('button', { name: 'Keep editing' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(screen.getByLabelText<HTMLTextAreaElement>('Memory').value).toBe(
      'Oversized type',
    )
    fireEvent.click(panel.getByRole('button', { name: 'Close' }))
    dialog = within(await screen.findByRole('alertdialog'))
    fireEvent.click(dialog.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('says so when the memories cannot be loaded', async () => {
    vi.mocked(listMemories).mockRejectedValue(new Error('Offline'))
    await openApp('/settings')
    expect((await (await section()).findByRole('alert')).textContent).toBe(
      'Could not load your memories. Please try again.',
    )
  })

  it('asks the server for nothing when a visitor opens Settings', async () => {
    await openApp('/settings', false)
    expect(screen.queryByText('Taste profile')).toBeNull()
    expect(listMemories).not.toHaveBeenCalled()
    expect(listMemoryEvidence).not.toHaveBeenCalled()
  })
})
