import type { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Owner } from '@/lib/auth/owner'
import { NOT_AUTHORIZED_MESSAGE } from '@/lib/auth/owner'
import { listGallery, listGalleryTags } from '@/lib/items/server'
import { bootstrapKey, createQueryClient } from '@/lib/query-client'
import { Route as RootRoute } from '@/routes/__root'
import { Route } from '@/routes/index'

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
  permanentlyDeleteItem: vi.fn(),
  saveItemEdits: vi.fn(),
}))
window.scrollTo = () => undefined

afterEach(cleanup)
beforeEach(() => {
  vi.mocked(listGallery).mockReset()
  vi.mocked(listGallery).mockResolvedValue({ items: [], nextCursor: null })
  vi.mocked(listGalleryTags).mockResolvedValue(['poster', 'warm'])
})

async function openGallery(url: string, owner: Owner | null = null) {
  const queryClient = createQueryClient()
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    beforeLoad: (async () => {
      const data = await (async (): Promise<{
        contactUrl: string | null
        inboxCount: number
        owner: Owner | null
      }> => ({ contactUrl: null, inboxCount: 0, owner }))()
      queryClient.setQueryData(bootstrapKey, data)
      return data
    }) as typeof RootRoute.options.beforeLoad,
    component: RootRoute.options.component,
  })
  const routeTree = root.addChildren([
    createRoute({ ...Route.options, getParentRoute: () => root, path: '/' }),
  ])
  const router = createRouter({
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: [url] }),
    routeTree,
  })
  setupRouterSsrQueryIntegration({ queryClient, router })
  await act(() => router.load())
  const view = render(<RouterProvider router={router as never} />)
  return { router, view }
}

const tagsFilter = () =>
  screen.getByRole<HTMLInputElement>('combobox', {
    name: 'Tags (match all selected)',
  })

function openTags() {
  act(() => tagsFilter().focus())
  fireEvent.keyDown(tagsFilter(), { key: 'ArrowDown' })
}

async function pickTag(tag: string) {
  openTags()
  fireEvent.change(tagsFilter(), { target: { value: tag } })
  fireEvent.click(await screen.findByRole('option', { name: tag }))
}

/** What the browser does when Enter is pressed in the search input. */
function submitSearch() {
  const { form } = screen.getByRole<HTMLInputElement>('searchbox')
  form?.requestSubmit()
}

it('restores a shared filtered URL, including after a reload', async () => {
  const url = '/?q=warm&tags=%5B%22poster%22%2C%22warm%22%5D&type=image'
  const { view } = await openGallery(url)
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('warm')
  expect(screen.getByDisplayValue('Image')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Remove poster' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Remove warm' })).toBeTruthy()
  expect(listGallery).toHaveBeenLastCalledWith(
    expect.objectContaining({
      data: { q: 'warm', tags: ['poster', 'warm'], type: 'image' },
    }),
  )
  expect(screen.getByText('No items match these filters.')).toBeTruthy()
  view.unmount()
  await openGallery(url)
  expect(listGallery).toHaveBeenLastCalledWith(
    expect.objectContaining({
      data: { q: 'warm', tags: ['poster', 'warm'], type: 'image' },
    }),
  )
})

it('writes combined filters to the URL, supports back, and clears the view', async () => {
  const { router } = await openGallery('/')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'warm' } })
  submitSearch()
  await waitFor(() => expect(router.state.location.search.q).toBe('warm'))
  await pickTag('poster')
  await waitFor(() =>
    expect(router.state.location.search.tags).toEqual(['poster']),
  )
  await pickTag('warm')
  await waitFor(() =>
    expect(router.state.location.search.tags).toEqual(['poster', 'warm']),
  )
  fireEvent.change(screen.getByRole('combobox', { name: 'Type' }), {
    target: { value: 'image' },
  })
  await waitFor(() => expect(router.state.location.search.type).toBe('image'))
  await act(() => router.history.back())
  await waitFor(() =>
    expect(screen.getByDisplayValue('All types')).toBeTruthy(),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  await waitFor(() => expect(router.state.location.search).toEqual({}))
  expect(await screen.findByText('Nothing here yet.')).toBeTruthy()
})

it('narrows many tags by typing and lists them alphabetically with the selected ones', async () => {
  vi.mocked(listGalleryTags).mockResolvedValue([
    'zine',
    ...Array.from({ length: 200 }, (_, index) => `tag ${index}`),
    'amber',
  ])
  await openGallery('/?tags=%5B%22retired%22%5D')
  expect(screen.queryByRole('listbox')).toBeNull()
  openTags()
  const list = await screen.findByRole('listbox')
  const names = within(list)
    .getAllByRole('option')
    .map(option => option.textContent)
  expect(names).toHaveLength(203)
  expect(names[0]).toBe('amber')
  expect(names[1]).toBe('retired')
  expect(names.at(-1)).toBe('zine')
  expect(
    screen
      .getByRole('option', { name: 'retired' })
      .getAttribute('aria-selected'),
  ).toBe('true')
  fireEvent.change(tagsFilter(), { target: { value: 'zi' } })
  await waitFor(() =>
    expect(within(list).getAllByRole('option')).toHaveLength(1),
  )
  expect(screen.getByRole('option', { name: 'zine' })).toBeTruthy()
  fireEvent.change(tagsFilter(), { target: { value: 'nothing' } })
  expect(await screen.findByText('No tags found.')).toBeTruthy()
})

it('keeps every tag picked while the first results are still loading', async () => {
  const { router } = await openGallery('/')
  let finish: () => void = () => undefined
  vi.mocked(listGallery).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = () => resolve({ items: [], nextCursor: null })
      }),
  )
  await pickTag('poster')
  expect(
    await screen.findByRole('button', { name: 'Remove poster' }),
  ).toBeTruthy()
  expect(router.state.resolvedLocation?.search).toEqual({})
  await pickTag('warm')
  await act(async () => finish())
  await waitFor(() =>
    expect(router.state.location.search.tags).toEqual(['poster', 'warm']),
  )
})

it('keeps a type still loading when a search is submitted', async () => {
  const { router } = await openGallery('/')
  let finish: () => void = () => undefined
  vi.mocked(listGallery).mockReturnValueOnce(
    new Promise(resolve => {
      finish = () => resolve({ items: [], nextCursor: null })
    }),
  )
  fireEvent.change(screen.getByRole('combobox', { name: 'Type' }), {
    target: { value: 'link' },
  })
  expect(screen.getByDisplayValue('Link')).toBeTruthy()
  expect(router.state.resolvedLocation?.search).toEqual({})
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'warm' } })
  submitSearch()
  await act(async () => finish())
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ q: 'warm', type: 'link' }),
  )
})

it('adds a tag to the ones in a URL that is still loading', async () => {
  const { router } = await openGallery('/')
  let finish: () => void = () => undefined
  vi.mocked(listGallery).mockReturnValueOnce(
    new Promise(resolve => {
      finish = () => resolve({ items: [], nextCursor: null })
    }),
  )
  await act(async () => router.history.push('/?tags=%5B%22poster%22%5D'))
  expect(router.state.resolvedLocation?.search).toEqual({})
  await pickTag('warm')
  await act(async () => finish())
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ tags: ['poster', 'warm'] }),
  )
})

it('removes one selected tag and keeps the other filters', async () => {
  const { router } = await openGallery(
    '/?q=warm&tags=%5B%22poster%22%2C%22warm%22%5D',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Remove poster' }))
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ q: 'warm', tags: ['warm'] }),
  )
  expect(screen.queryByRole('button', { name: 'Remove poster' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Remove warm' }))
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ q: 'warm' }),
  )
})

it('picks a tag with the keyboard without submitting a search draft', async () => {
  const { router } = await openGallery('/')
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'draft' },
  })
  openTags()
  fireEvent.change(tagsFilter(), { target: { value: 'post' } })
  await screen.findByRole('option', { name: 'poster' })
  fireEvent.keyDown(tagsFilter(), { key: 'ArrowDown' })
  fireEvent.keyDown(tagsFilter(), { key: 'Enter' })
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ tags: ['poster'] }),
  )
  expect(tagsFilter().value).toBe('')
  // Enter without a highlighted option must not reach the search form.
  expect(tagsFilter().form).toBeNull()
})

it('has a search input with a decorative icon and no search button', async () => {
  await openGallery('/')
  const input = screen.getByRole<HTMLInputElement>('searchbox', {
    name: 'Search',
  })
  expect(input.placeholder).toBe('Search')
  expect(input.closest('search')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Search' })).toBeNull()
  expect(input.form?.querySelector('svg')?.getAttribute('aria-hidden')).toBe(
    'true',
  )
})

it('keeps filters when paging and replaces accumulated items when filters change', async () => {
  const item = (id: string) => ({
    credit: null,
    description: id,
    id,
    image: null,
    media: [],
    note: id,
    publishedAt: 1,
    sourceUrl: null,
    tags: ['warm'],
    title: id,
    type: 'note' as const,
  })
  vi.mocked(listGallery)
    .mockResolvedValueOnce({ items: [item('first')], nextCursor: '1.first' })
    .mockResolvedValueOnce({ items: [item('second')], nextCursor: null })
    .mockResolvedValueOnce({ items: [item('filtered')], nextCursor: null })
  await openGallery('/?q=warm&type=note')
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
  expect(await screen.findByRole('link', { name: 'second' })).toBeTruthy()
  expect(listGallery).toHaveBeenLastCalledWith(
    expect.objectContaining({
      data: { cursor: '1.first', q: 'warm', type: 'note' },
    }),
  )
  await pickTag('poster')
  expect(await screen.findByRole('link', { name: 'filtered' })).toBeTruthy()
  expect(screen.queryByRole('link', { name: 'first' })).toBeNull()
  expect(screen.queryByRole('link', { name: 'second' })).toBeNull()
  expect(listGallery).toHaveBeenLastCalledWith(
    expect.objectContaining({
      data: { q: 'warm', tags: ['poster'], type: 'note' },
    }),
  )
})

it('shows manual add only to the owner', async () => {
  const { view } = await openGallery('/')
  expect(screen.queryByRole('button', { name: 'Add item' })).toBeNull()
  view.unmount()
  await openGallery('/', {
    email: 'owner@example.com',
    image: null,
    name: 'Owner',
  })
  expect(screen.getByRole('button', { name: 'Add item' })).toBeTruthy()
})

it('renders the gallery for malformed search params and omits empty URL filters', async () => {
  const { router } = await openGallery(
    '/?q=%5B42%5D&tags=%5B%22%22%2C%22%20%20%22%2Cnull%5D&type=video&unknown=ignored',
  )
  expect(await screen.findByText('Nothing here yet.')).toBeTruthy()
  expect(router.state.location.search).toEqual({})
  expect(listGallery).toHaveBeenLastCalledWith(
    expect.objectContaining({ data: {} }),
  )
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '   ' } })
  submitSearch()
  await waitFor(() => expect(router.state.location.searchStr).toBe(''))
})

it.each([
  ['NOT_AUTHORIZED', NOT_AUTHORIZED_MESSAGE],
  ['access_denied', 'Sign-in failed. Please try again.'],
])(
  'preserves the %s auth error without sending it as a gallery filter',
  async (error, message) => {
    const { router } = await openGallery(
      `/?error=${error}&q=warm&unknown=ignored`,
    )
    expect(screen.getByRole('alert').textContent).toBe(message)
    expect(router.state.location.search).toEqual({ error, q: 'warm' })
    expect(listGallery).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { q: 'warm' } }),
    )
  },
)

it('drops malformed auth errors without breaking the gallery', async () => {
  const { router } = await openGallery('/?error=%5B42%5D')
  expect(await screen.findByText('Nothing here yet.')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(router.state.location.search).toEqual({})
})
