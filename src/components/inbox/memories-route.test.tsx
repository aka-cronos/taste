import type { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Owner } from '@/lib/auth/owner'
import { inboxSelectionSchema } from '@/lib/items/edit-input'
import { getOwnerItem, getOwnerTags } from '@/lib/items/manage-server'
import type { Memory } from '@/lib/memories/model'
import { editMemorySchema } from '@/lib/memories/model'
import {
  deleteMemories,
  discardMemories,
  editMemory,
  listMemories,
  listMemoryEvidence,
  publishMemories,
} from '@/lib/memories/server'
import { createQueryClient } from '@/lib/query-client'
import { Route as RootRoute } from '@/routes/__root'
import { Route } from '@/routes/inbox_.memories'
import { ownerItemFor } from '@/test/owner-item'
import { renderRouter, stubBootstrap } from '@/test/router'

vi.mock('sonner', () => ({ toast: { success: vi.fn() } }))
vi.mock('@/lib/collections/server', async () =>
  (await import('@/test/collections-server')).createCollectionsServerFake(),
)
vi.mock('@/lib/memories/server', () => ({
  createMemory: vi.fn(),
  deleteMemories: vi.fn(),
  discardMemories: vi.fn(),
  editMemory: vi.fn(),
  listMemories: vi.fn(),
  listMemoryEvidence: vi.fn(),
  publishMemories: vi.fn(),
}))
vi.mock('@/lib/items/inbox-server', () => ({
  deleteInbox: vi.fn(),
  discardInbox: vi.fn(),
  publishInbox: vi.fn(),
}))
vi.mock('@/lib/items/manage-server', () => ({
  changeItemVisibility: vi.fn(),
  getOwnerItem: vi.fn(),
  getOwnerTags: vi.fn(),
  permanentlyDeleteItem: vi.fn(),
  saveItemEdits: vi.fn(),
}))
vi.mock('@/lib/items/server', () => ({
  getGalleryItem: vi.fn(),
  listGallery: vi.fn(() => Promise.resolve({ items: [], nextCursor: null })),
}))
vi.mock('@/lib/request-origin', () => ({
  getRequestOrigin: () => 'https://taste.example',
}))
window.scrollTo = () => undefined

const owner: Owner = { email: 'owner@example.com', image: null, name: 'Owner' }
const WARM = 'Warm palettes with one accent'
const TYPE = 'Oversized type'
const DISCARD_COPY =
  /Taste remembers the text so agents won't propose it again\. You can undo that by adding it yourself on the Memories page/u
const DELETE_COPY =
  /Taste does not remember it, so agents may propose it again/u
const EMPTY_COPY = /Agents propose memories as they curate/u

let stored: Memory[]

function pending(id: string, text: string, evidence: string[] = []): Memory {
  return {
    createdAt: 1,
    evidence,
    id,
    origin: 'agent',
    publishedAt: null,
    status: 'inbox',
    text,
    updatedAt: 1,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  stored = [pending('a', WARM, ['poster', 'gone', 'note']), pending('b', TYPE)]
  vi.mocked(listMemories).mockImplementation(() => Promise.resolve(stored))
  vi.mocked(listMemoryEvidence).mockResolvedValue([
    { id: 'note', image: null, label: 'A note', type: 'note' },
    {
      id: 'poster',
      image: {
        height: 1,
        previewUrl: '/media/p/small',
        url: '/media/p',
        width: 1,
      },
      label: 'Poster',
      type: 'image',
    },
  ])
  const removeSelected = (options: { data?: unknown } | undefined) => {
    const { ids } = inboxSelectionSchema.parse(options?.data)
    stored = stored.filter(memory => !ids.includes(memory.id))
    return Promise.resolve(ids.length)
  }
  vi.mocked(publishMemories).mockImplementation(removeSelected)
  vi.mocked(discardMemories).mockImplementation(removeSelected)
  vi.mocked(deleteMemories).mockImplementation(removeSelected)
  vi.mocked(editMemory).mockImplementation(options => {
    const { evidence, id, text } = editMemorySchema.parse(options?.data)
    const edited = pending(id, text, evidence)
    stored = stored.map(memory => (memory.id === id ? edited : memory))
    return Promise.resolve(edited)
  })
  vi.mocked(getOwnerTags).mockResolvedValue([])
  vi.mocked(getOwnerItem).mockResolvedValue(
    ownerItemFor({
      credit: null,
      description: '',
      id: 'poster',
      image: null,
      media: [],
      note: 'Poster',
      publishedAt: 1,
      sourceUrl: null,
      tags: [],
      title: 'Poster',
      type: 'note',
    }),
  )
})
afterEach(cleanup)

async function openMemories(signedIn: Owner | null = owner) {
  stubBootstrap({
    inboxCount: 3,
    inboxMemoryCount: signedIn ? 2 : 0,
    owner: signedIn,
  })
  const queryClient = createQueryClient()
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    beforeLoad: RootRoute.options.beforeLoad,
  })
  const router = createRouter({
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: ['/inbox/memories'] }),
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: '/' }),
      createRoute({ getParentRoute: () => root, path: '/items/$id' }),
      createRoute({ getParentRoute: () => root, path: '/memories' }),
      createRoute({ getParentRoute: () => root, path: '/inbox' }),
      createRoute({ getParentRoute: () => root, path: '/inbox/discarded' }),
      createRoute({
        ...Route.options,
        getParentRoute: () => root,
        path: '/inbox/memories',
      }),
    ]),
  })
  setupRouterSsrQueryIntegration({ queryClient, router })
  await renderRouter(router)
  return router
}

function row(text: string) {
  const li = screen.getByText(text).closest('li')
  if (!li) {
    throw new Error(`No row for ${text}`)
  }
  return within(li)
}

it('shows each pending memory with its origin and its evidence, in order', async () => {
  await openMemories()
  expect(
    screen
      .getByRole('link', { name: 'Memories, 2 waiting' })
      .getAttribute('aria-current'),
  ).toBe('page')
  expect(
    screen.getByText('2 memories waiting. Only you can see them.'),
  ).toBeTruthy()
  const warm = row(WARM)
  expect(warm.getByText('Proposed by an agent')).toBeTruthy()
  // An item deleted while the page loaded is left out.
  expect(
    within(warm.getByRole('list', { name: 'Evidence' }))
      .getAllByRole('link')
      .map(link => link.getAttribute('aria-label')),
  ).toEqual(['Poster', 'A note'])
  expect(document.querySelector('li img')?.getAttribute('src')).toBe(
    '/media/p/small',
  )
  expect(row(TYPE).queryByRole('list', { name: 'Evidence' })).toBeNull()
})

it('opens an evidence item over the tab', async () => {
  const router = await openMemories()
  fireEvent.click(screen.getByRole('link', { name: 'Poster' }))
  expect(await screen.findByRole('dialog', { name: 'Poster' })).toBeTruthy()
  expect(router.state.location.pathname).toBe('/inbox/memories')
  expect(router.history.location.pathname).toBe('/items/poster')
})

it('publishes one memory into the taste profile', async () => {
  await openMemories()
  fireEvent.click(row(WARM).getByRole('button', { name: 'Publish' }))
  await waitFor(() => expect(screen.queryByText(WARM)).toBeNull())
  expect(publishMemories).toHaveBeenCalledWith({ data: { ids: ['a'] } })
  expect(toast.success).toHaveBeenCalledWith(
    'Published 1 memory to your taste profile.',
  )
})

it.each([
  ['Discard', 'Discard', DISCARD_COPY, discardMemories],
  ['Delete', 'Delete permanently', DELETE_COPY, deleteMemories],
] as const)(
  '%s removes one memory only after confirming',
  async (action, confirm, copy, request) => {
    await openMemories()
    fireEvent.click(row(TYPE).getByRole('button', { name: action }))
    const dialog = within(
      await screen.findByRole('alertdialog', { name: `${action} 1 memory?` }),
    )
    expect(dialog.getByText(copy)).toBeTruthy()
    expect(request).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByRole('button', { name: confirm }))
    await waitFor(() => expect(screen.queryByText(TYPE)).toBeNull())
    expect(request).toHaveBeenCalledWith({ data: { ids: ['b'] } })
  },
)

it.each([
  ['Publish selected', null, publishMemories],
  ['Discard selected', 'Discard', discardMemories],
  ['Delete selected', 'Delete permanently', deleteMemories],
] as const)(
  '%s acts on every checked memory',
  async (name, confirm, request) => {
    await openMemories()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
    fireEvent.click(screen.getByRole('button', { name }))
    if (confirm) {
      const dialog = await screen.findByRole('alertdialog')
      fireEvent.click(within(dialog).getByRole('button', { name: confirm }))
    }
    expect(await screen.findByText('No memories to review.')).toBeTruthy()
    expect(request).toHaveBeenCalledWith({ data: { ids: ['a', 'b'] } })
  },
)

it('lists as many as one action can take, and says how many wait', async () => {
  stored = Array.from({ length: 101 }, (_, index) =>
    pending(`m${index}`, `Memory ${index}`),
  )
  await openMemories()
  expect(
    screen.getByText('101 memories waiting. Only you can see them.'),
  ).toBeTruthy()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
  expect(screen.getByText('100 selected')).toBeTruthy()
  expect(screen.queryByText('Memory 100')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Publish selected' }))
  expect(await screen.findByText('Memory 100')).toBeTruthy()
})

describe('editing a memory before publishing it', () => {
  const field = () => screen.getByLabelText<HTMLTextAreaElement>('Memory')
  const write = (text: string) =>
    fireEvent.change(field(), { target: { value: text } })
  const button = (name: string) =>
    screen.getByRole<HTMLButtonElement>('button', { name })
  const edit = (text: string) =>
    fireEvent.click(row(text).getByRole('button', { name: 'Edit' }))
  const closed = () =>
    waitFor(() => expect(screen.queryByLabelText('Memory')).toBeNull())

  it('changes its text and evidence, and leaves it waiting', async () => {
    await openMemories()
    edit(WARM)
    expect(field().value).toBe(WARM)
    expect(document.activeElement).toBe(field())
    write('Muted palettes')
    fireEvent.click(button('Remove Poster'))
    fireEvent.click(button('Save memory'))
    await closed()
    expect(editMemory).toHaveBeenCalledExactlyOnceWith({
      data: { evidence: ['note'], id: 'a', text: 'Muted palettes' },
    })
    const edited = row('Muted palettes')
    expect(edited.getByRole('button', { name: 'Publish' })).toBeTruthy()
    expect(
      edited.getAllByRole('link').map(link => link.getAttribute('aria-label')),
    ).toEqual(['A note'])
    expect(document.activeElement?.contains(screen.getByText(TYPE))).toBe(false)
    expect(
      document.activeElement?.contains(screen.getByText('Muted palettes')),
    ).toBe(true)
    expect(publishMemories).not.toHaveBeenCalled()
  })

  it('holds the review actions while the form is open', async () => {
    await openMemories()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
    edit(WARM)
    // Publishing now would send agents the text being corrected.
    expect(button('Publish selected').disabled).toBe(true)
    expect(button('Discard selected').disabled).toBe(true)
    expect(button('Delete selected').disabled).toBe(true)
    const other = row(TYPE)
    for (const name of ['Publish', 'Edit', 'Discard', 'Delete']) {
      expect(
        other.getByRole<HTMLButtonElement>('button', { name }).disabled,
      ).toBe(true)
    }
    fireEvent.click(button('Cancel'))
    await closed()
    expect(screen.getByText(WARM)).toBeTruthy()
    expect(editMemory).not.toHaveBeenCalled()
    expect(screen.getByText('2 selected')).toBeTruthy()
    expect(button('Publish selected').disabled).toBe(false)
  })

  it('cannot start while an action runs', async () => {
    vi.mocked(publishMemories).mockReturnValue(new Promise(() => undefined))
    await openMemories()
    fireEvent.click(row(WARM).getByRole('button', { name: 'Publish' }))
    await waitFor(() =>
      expect(
        row(WARM).getByRole<HTMLButtonElement>('button', { name: 'Edit' })
          .disabled,
      ).toBe(true),
    )
  })

  it.each(['text', 'evidence'] as const)(
    'says why the %s was refused, and keeps the draft',
    async name => {
      const refusal = `The ${name} was refused.`
      vi.mocked(editMemory).mockResolvedValueOnce({
        fieldErrors: { [name]: refusal },
      })
      await openMemories()
      edit(WARM)
      write('Muted palettes')
      fireEvent.click(button('Save memory'))
      const reason = await screen.findByText(refusal)
      const control =
        name === 'text' ? field() : screen.getByLabelText('Evidence (optional)')
      expect(control.getAttribute('aria-invalid')).toBe('true')
      expect(control.getAttribute('aria-describedby')).toContain(
        reason.closest('[id]')?.id,
      )
      expect(field().value).toBe('Muted palettes')
    },
  )

  it('asks before leaving the tab loses the draft', async () => {
    const router = await openMemories()
    edit(WARM)
    write('Muted palettes')
    const leave = () =>
      fireEvent.click(screen.getByRole('link', { name: 'Discarded' }))
    leave()
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Discard changes?',
    })
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Keep editing' }),
    )
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(router.state.location.pathname).toBe('/inbox/memories')
    expect(field().value).toBe('Muted palettes')
    leave()
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Discard',
      }),
    )
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/inbox/discarded'),
    )
  })

  it('keeps the draft under an evidence item, without asking', async () => {
    stored = [pending('a', WARM), pending('b', TYPE, ['poster'])]
    await openMemories()
    edit(WARM)
    write('Muted palettes')
    fireEvent.click(screen.getByRole('link', { name: 'Poster' }))
    const drawer = await screen.findByRole('dialog', { name: 'Poster' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(field().value).toBe('Muted palettes')
  })
})

it('explains where memories come from when none wait', async () => {
  stored = []
  await openMemories()
  expect(screen.getByText(EMPTY_COPY)).toBeTruthy()
  expect(
    screen.getByRole('link', { name: 'add your own' }).getAttribute('href'),
  ).toBe('/memories')
  expect(screen.queryByRole('button', { name: 'Publish selected' })).toBeNull()
})

it('hides memories from visitors without asking the server', async () => {
  await openMemories(null)
  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeTruthy()
  expect(listMemories).not.toHaveBeenCalled()
  expect(listMemoryEvidence).not.toHaveBeenCalled()
})
