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
import { z } from 'zod'
import { getOwnerItem, getOwnerTags } from '@/lib/items/manage-server'
import type { GalleryItem } from '@/lib/items/model'
import { listGallery } from '@/lib/items/server'
import type { Memory } from '@/lib/memories/model'
import { editMemorySchema, memoryDraftSchema } from '@/lib/memories/model'
import {
  createMemory,
  deleteMemories,
  editMemory,
  listMemories,
  listMemoryEvidence,
} from '@/lib/memories/server'
import { Route as RootRoute } from '@/routes/__root'
import { Route as MemoriesRoute } from '@/routes/memories'
import { expectNamedWhileOpen } from '@/test/combobox'
import { ownerItemFor } from '@/test/owner-item'
import {
  createAppRouter,
  hydrateRouter,
  renderRouter,
  stubBootstrap,
} from '@/test/router'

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
vi.mock('@/lib/memories/server', () => ({
  createMemory: vi.fn(),
  deleteMemories: vi.fn(),
  editMemory: vi.fn(),
  listMemories: vi.fn(),
  listMemoryEvidence: vi.fn(),
}))
vi.mock('@/lib/items/server', () => ({
  getGalleryItem: vi.fn(),
  listGallery: vi.fn(),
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
vi.mock('@/lib/request-origin', () => ({
  getRequestOrigin: () => 'https://taste.example',
}))

const EMPTY_PROFILE = /Agents propose memories as they curate/u

const WARM = 'Warm palettes'
let profile: Memory[]

let history: RouterHistory | undefined
afterEach(() => {
  cleanup()
  history?.destroy()
  history = undefined
})

function createPageRouter(pageHistory?: RouterHistory) {
  return createAppRouter({
    history: pageHistory,
    root: {
      beforeLoad: RootRoute.options.beforeLoad,
      component: RootRoute.options.component,
      validateSearch: RootRoute.options.validateSearch,
    },
    routes: {
      '/': { component: () => <h1>Gallery</h1> },
      '/collections': { component: () => <h1>Collections page</h1> },
      '/items/$id': {},
      '/memories': MemoriesRoute.options,
    },
    url: '/memories',
  })
}

function signIn(signedIn: boolean) {
  stubBootstrap({
    owner: signedIn
      ? { email: 'owner@example.com', image: null, name: 'Owner' }
      : null,
  })
}

async function openMemories() {
  signIn(true)
  window.history.replaceState(null, '', '/memories')
  history = createBrowserHistory()
  const router = createPageRouter(history)
  await renderRouter(router)
  return router
}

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
  vi.clearAllMocks()
  vi.mocked(getOwnerTags).mockResolvedValue([])
  vi.mocked(getOwnerItem).mockResolvedValue(
    ownerItemFor(item('poster', 'Poster')),
  )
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

const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))
const write = (text: string) =>
  fireEvent.change(screen.getByLabelText('Memory'), {
    target: { value: text },
  })
const texts = () =>
  within(screen.getByRole('list', { name: 'Published memories' }))
    .getAllByRole('paragraph')
    .map(({ textContent }) => textContent)
function typeDebounced(input: HTMLElement, value: string) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    fireEvent.change(input, { target: { value } })
    act(() => {
      vi.advanceTimersByTime(250)
    })
  } finally {
    vi.useRealTimers()
  }
}

async function pick(name: string) {
  const picker = screen.getByRole('combobox', { name: 'Evidence (optional)' })
  act(() => picker.focus())
  typeDebounced(picker, name)
  fireEvent.keyDown(picker, { key: 'ArrowDown' })
  await waitFor(() =>
    expect(listGallery).toHaveBeenCalledWith(
      expect.objectContaining({ data: { q: name } }),
    ),
  )
  fireEvent.click(await screen.findByRole('option', { name }))
}

it('publishes a memory written by hand, with the evidence picked', async () => {
  await openMemories()
  press('Add memory')
  write('Oversized type')
  await pick('Type specimen')
  press('Save memory')
  await waitFor(() => expect(screen.queryByLabelText('Memory')).toBeNull())
  expect(createMemory).toHaveBeenCalledExactlyOnceWith({
    data: { evidence: ['type'], text: 'Oversized type' },
  })
  expect(texts()).toEqual(['Oversized type', WARM])
  expect(toast.success).toHaveBeenCalledWith('Added to your taste profile.')
})

it('keeps the evidence field and its list named while the list is open', async () => {
  await openMemories()
  press('Add memory')
  await expectNamedWhileOpen('Evidence (optional)')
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
    screen.getByRole<HTMLInputElement>('combobox', {
      name: 'Evidence (optional)',
    })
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
    await openMemories()
    press('Add memory')
    write('Oversized type')
    await pick('Type specimen')
    act(() => picker().focus())
    typeDebounced(picker(), 'poster')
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
    press('Save memory')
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
  await openMemories()
  press(`Edit ${WARM}`)
  expect(screen.getByLabelText<HTMLTextAreaElement>('Memory').value).toBe(WARM)
  write('Muted palettes')
  press('Remove Poster')
  await pick('Type specimen')
  press('Save memory')
  await waitFor(() => expect(screen.queryByLabelText('Memory')).toBeNull())
  expect(editMemory).toHaveBeenCalledExactlyOnceWith({
    data: { evidence: ['type'], id: 'warm', text: 'Muted palettes' },
  })
  expect(texts()).toEqual(['Muted palettes'])
})

describe('where focus lands when the form closes', () => {
  const OTHER = 'Oversized type'
  const button = (name: string) => screen.getByRole('button', { name })
  const closed = () =>
    waitFor(() => expect(screen.queryByLabelText('Memory')).toBeNull())
  const rowOf = (text: string) => screen.getByText(text).closest('li')

  beforeEach(() => {
    profile = [published('other', OTHER, []), published('warm', WARM, [])]
  })

  it('returns to the edited memory after saving', async () => {
    await openMemories()
    press(`Edit ${WARM}`)
    write('Muted palettes')
    press('Save memory')
    await closed()
    await waitFor(() =>
      expect(document.activeElement).toBe(rowOf('Muted palettes')),
    )
  })

  it('returns to the edited memory after canceling', async () => {
    await openMemories()
    press(`Edit ${WARM}`)
    press('Cancel')
    await closed()
    expect(document.activeElement).toBe(rowOf(WARM))
  })

  it('returns to "Add memory" after saving a new one', async () => {
    await openMemories()
    press('Add memory')
    write('Muted palettes')
    press('Save memory')
    await closed()
    await waitFor(() =>
      expect(document.activeElement).toBe(button('Add memory')),
    )
  })

  it('returns to "Add memory" after canceling a new one', async () => {
    await openMemories()
    press('Add memory')
    press('Cancel')
    await closed()
    expect(document.activeElement).toBe(button('Add memory'))
  })

  it('falls back to the page when the edited memory is gone', async () => {
    const router = await openMemories()
    press(`Edit ${WARM}`)
    profile = [published('other', OTHER, [])]
    await act(() => router.options.context.queryClient.invalidateQueries())
    await closed()
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('main')),
    )
  })

  it('leaves focus alone when the owner has moved it elsewhere', async () => {
    const router = await openMemories()
    press(`Edit ${WARM}`)
    const link = screen.getByRole('link', { name: 'Collections' })
    act(() => link.focus())
    profile = [published('other', OTHER, [])]
    await act(() => router.options.context.queryClient.invalidateQueries())
    await closed()
    expect(document.activeElement).toBe(link)
  })
})

it('needs a text, and keeps the draft with the reason it was refused', async () => {
  const refusal = 'This memory is already in the taste profile.'
  vi.mocked(createMemory).mockResolvedValueOnce({
    fieldErrors: { text: refusal },
  })
  await openMemories()
  press('Add memory')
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
  await openMemories()
  press('Add memory')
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
  await openMemories()
  press(`Delete ${WARM}`)
  const dialog = within(await screen.findByRole('alertdialog'))
  expect(deleteMemories).not.toHaveBeenCalled()
  fireEvent.click(dialog.getByRole('button', { name: 'Delete' }))
  expect(await screen.findByText(EMPTY_PROFILE)).toBeTruthy()
  expect(deleteMemories).toHaveBeenCalledWith({ data: { ids: ['warm'] } })
})

it('lists the published memories, with the header link marked as current', async () => {
  await openMemories()
  expect(
    screen.getByRole('heading', { level: 1, name: 'Memories' }),
  ).toBeTruthy()
  expect(
    screen.getByRole('link', { name: 'Memories' }).getAttribute('aria-current'),
  ).toBe('page')
  expect(texts()).toEqual([WARM])
  expect(listMemories).toHaveBeenCalledWith(
    expect.objectContaining({ data: { status: 'published' } }),
  )
  // No Discard: it would tell agents the owner rejects the insight.
  expect(
    within(screen.getByRole('list', { name: 'Published memories' }))
      .getAllByRole('button')
      .map(button => button.getAttribute('aria-label')),
  ).toEqual([`Edit ${WARM}`, `Delete ${WARM}`])
})

it('opens an evidence item over the page, and keeps a draft under it', async () => {
  const router = await openMemories()
  press('Add memory')
  write('Oversized type')
  fireEvent.click(screen.getByRole('link', { name: 'Poster' }))
  const drawer = await screen.findByRole('dialog', { name: 'Poster' })
  expect(window.location.pathname).toBe('/items/poster')
  expect(router.state.location.pathname).toBe('/memories')
  expect(screen.queryByRole('alertdialog')).toBeNull()
  fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(window.location.pathname).toBe('/memories')
  expect(screen.getByLabelText<HTMLTextAreaElement>('Memory').value).toBe(
    'Oversized type',
  )
})

it('asks before leaving the page loses a draft', async () => {
  const router = await openMemories()
  press('Add memory')
  write('Oversized type')
  const leave = () =>
    fireEvent.click(screen.getByRole('link', { name: 'Collections' }))
  leave()
  await screen.findByRole('alertdialog', { name: 'Discard changes?' })
  press('Keep editing')
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(router.state.location.pathname).toBe('/memories')
  expect(screen.getByLabelText<HTMLTextAreaElement>('Memory').value).toBe(
    'Oversized type',
  )
  leave()
  await screen.findByRole('alertdialog')
  press('Discard')
  expect(
    await screen.findByRole('heading', { name: 'Collections page' }),
  ).toBeTruthy()
})

it('gives visitors a not-found page, with no memory in the HTML', async () => {
  signIn(false)
  let html = ''
  await hydrateRouter(
    () => createPageRouter(),
    container => {
      html = container.innerHTML
    },
  )
  expect(html).toContain('Page not found')
  expect(html).not.toContain('Memories')
  expect(html).not.toContain(WARM)
  expect(html).not.toContain('Poster')
  // Nothing was read, so nothing travels in the page's data either.
  expect(listMemories).not.toHaveBeenCalled()
  expect(listMemoryEvidence).not.toHaveBeenCalled()
})
