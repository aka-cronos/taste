import type { QueryClient } from '@tanstack/react-query'
import type { RouterHistory } from '@tanstack/react-router'
import {
  createBrowserHistory,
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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Owner } from '@/lib/auth/owner'
import { addManualItem } from '@/lib/items/add'
import type { ItemEditorData } from '@/lib/items/edit-input'
import {
  changeItemVisibility,
  getOwnerItem,
  getOwnerTags,
  permanentlyDeleteItem,
  saveItemEdits,
} from '@/lib/items/manage-server'
import type { GalleryItem } from '@/lib/items/model'
import {
  getGalleryItem,
  listGallery,
  listGalleryTags,
} from '@/lib/items/server'
import { bootstrapKey, createQueryClient } from '@/lib/query-client'
import { Route as RootRoute } from '@/routes/__root'
import { Route as GalleryRoute } from '@/routes/index'
import { Route as ItemRoute } from '@/routes/items/$id'
import { ownerItemFor } from '@/test/owner-item'
import { DESKTOP_WIDTH, setViewport } from '@/test/viewport'

/** The share button's name in either mode. */
const SHARE_NAME = /^(?:Share|Copy link)$/u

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
  getOwnerTags: vi.fn(),
  permanentlyDeleteItem: vi.fn(),
  saveItemEdits: vi.fn(),
}))
vi.mock('@/lib/request-origin', () => ({
  getRequestOrigin: () => 'https://taste.example',
}))
window.scrollTo = () => undefined

const owner: Owner = { email: 'owner@example.com', image: null, name: 'Owner' }
let items: Record<string, GalleryItem>
/** Ids of items in the owner's inbox; the rest are published. */
let inbox: Set<string>

function note(id: string, title: string): GalleryItem {
  return {
    credit: null,
    description: `${title} description`,
    id,
    image: null,
    media: [],
    note: `${title} note`,
    publishedAt: 1,
    sourceUrl: null,
    tags: [],
    title,
    type: 'note',
  }
}

function itemFor(options: { data?: unknown } | undefined) {
  return items[(options?.data as { id?: string } | undefined)?.id ?? '']
}

beforeEach(() => {
  vi.resetAllMocks()
  items = { a: note('a', 'Alpha'), b: note('b', 'Beta') }
  inbox = new Set()
  vi.mocked(listGallery).mockImplementation(() =>
    Promise.resolve({ items: Object.values(items), nextCursor: null }),
  )
  vi.mocked(listGalleryTags).mockResolvedValue([])
  vi.mocked(getGalleryItem).mockImplementation(options =>
    Promise.resolve(itemFor(options) ?? null),
  )
  vi.mocked(getOwnerTags).mockResolvedValue([])
  vi.mocked(getOwnerItem).mockImplementation(options => {
    const item = itemFor(options)
    return Promise.resolve(
      item
        ? ownerItemFor(item, {
            status: inbox.has(item.id) ? 'inbox' : 'published',
          })
        : null,
    )
  })
})
let browserHistory: RouterHistory | undefined
afterEach(() => {
  cleanup()
  browserHistory?.destroy()
  browserHistory = undefined
})

function openBrowserApp() {
  window.history.replaceState(null, '', '/')
  browserHistory = createBrowserHistory()
  return openApp({ history: browserHistory, signedIn: true })
}

async function blockedBack(
  router: Awaited<ReturnType<typeof openApp>>['router'],
) {
  const rollback = new Promise<void>(resolve => {
    window.addEventListener(
      'popstate',
      () => {
        window.addEventListener('popstate', () => resolve(), { once: true })
      },
      { once: true },
    )
  })
  await act(async () => {
    router.history.back()
    await rollback
  })
}

async function openApp({
  history,
  signedIn = false,
  url = '/',
}: {
  history?: RouterHistory
  signedIn?: boolean
  url?: string
}) {
  const queryClient = createQueryClient()
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    beforeLoad: (async () => {
      const data = await ((): Promise<{
        contactUrl: string | null
        inboxCount: number
        owner: Owner | null
      }> =>
        Promise.resolve({
          contactUrl: null,
          inboxCount: 0,
          owner: signedIn ? owner : null,
        }))()
      queryClient.setQueryData(bootstrapKey, data)
      return data
    }) as typeof RootRoute.options.beforeLoad,
    component: RootRoute.options.component,
  })
  const routeTree = root.addChildren([
    createRoute({
      ...GalleryRoute.options,
      getParentRoute: () => root,
      path: '/',
    }),
    createRoute({
      ...ItemRoute.options,
      getParentRoute: () => root,
      path: '/items/$id',
    }),
  ])
  const router = createRouter({
    context: { queryClient },
    history: history ?? createMemoryHistory({ initialEntries: [url] }),
    routeTree,
  })
  setupRouterSsrQueryIntegration({ queryClient, router })
  await act(() => router.load())
  const view = render(<RouterProvider router={router as never} />)
  return { router, view }
}

async function navigatePanel(
  router: Awaited<ReturnType<typeof openApp>>['router'],
  search: { add: true } | { item: string },
) {
  await act(() => {
    router.navigate({
      mask: {
        to: 'item' in search ? `/items/${search.item}` : '/',
        unmaskOnReload: true,
      },
      search,
      to: '/',
    } as never)
  })
}

function drawer(name: string) {
  return screen.findByRole('dialog', { name })
}

async function waitForNoDrawer() {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}

it('opens a card in a drawer over the gallery with the item URL in the address bar', async () => {
  const { router } = await openApp({})
  fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
  const dialog = await drawer('Alpha')
  expect(within(dialog).getByText('Alpha description')).toBeTruthy()
  // The address bar shows the item page; the app stays on the gallery.
  expect(router.history.location.pathname).toBe('/items/a')
  expect(router.state.location.pathname).toBe('/')
  expect(router.state.location.search).toEqual({ item: 'a' })
  // The gallery stays rendered, but the modal blocks access to it.
  expect(screen.getByRole('link', { hidden: true, name: 'Beta' })).toBeTruthy()
  expect(screen.queryByRole('link', { name: 'Beta' })).toBeNull()
  expect(document.querySelector('[data-slot="drawer-overlay"]')).toBeTruthy()
  expect(
    dialog.closest('[data-slot="drawer-viewport"]')?.getAttribute('data-modal'),
  ).toBe('true')
  expect(listGallery).toHaveBeenCalledOnce()
  // Visitors see the detail only.
  expect(within(dialog).queryByRole('button', { name: 'Edit item' })).toBeNull()
})

it('renders the full item page on a direct visit, with ?edit=true', async () => {
  const { view } = await openApp({ url: '/items/a' })
  expect(screen.getByRole('heading', { level: 1, name: 'Alpha' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Gallery' })).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
  view.unmount()
  await openApp({ signedIn: true, url: '/items/a?edit=true' })
  expect(screen.getByRole('button', { name: 'Cancel editing' })).toBeTruthy()
  expect(screen.getByLabelText('Title')).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('renders the full item page when reloading an open drawer', async () => {
  const { router, view } = await openApp({})
  fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
  await drawer('Alpha')
  view.unmount()
  // A new router over the same history entry is a page reload.
  await openApp({ history: router.history })
  expect(
    await screen.findByRole('heading', { level: 1, name: 'Alpha' }),
  ).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('swaps the drawer between items and walks back through them', async () => {
  const { router } = await openApp({})
  fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
  await drawer('Alpha')
  await navigatePanel(router, { item: 'b' })
  await drawer('Beta')
  expect(router.history.location.pathname).toBe('/items/b')
  await act(() => router.history.back())
  await drawer('Alpha')
  expect(router.history.location.pathname).toBe('/items/a')
  await act(() => router.history.back())
  await waitForNoDrawer()
  expect(router.history.location.pathname).toBe('/')
})

it('closes the drawer from its close button and keeps the filters', async () => {
  const { router } = await openApp({ url: '/?q=alpha' })
  fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
  const dialog = await drawer('Alpha')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
  await waitForNoDrawer()
  expect(router.state.location.search).toEqual({ q: 'alpha' })
  expect(router.history.location.href).toBe('/?q=alpha')
})

it('lets the owner edit and save inside the drawer', async () => {
  vi.mocked(saveItemEdits).mockImplementation(options => {
    const data = options?.data as ItemEditorData
    items.a = { ...(items.a as GalleryItem), title: data.title }
    return Promise.resolve()
  })
  await openApp({ signedIn: true })
  fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
  let dialog = await drawer('Alpha')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Edit item' }))
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Cancel editing' }),
  )
  expect(within(dialog).queryByLabelText('Title')).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Edit item' }))
  fireEvent.change(within(dialog).getByLabelText('Title'), {
    target: { value: 'Updated' },
  })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
  dialog = await drawer('Updated')
  expect(saveItemEdits).toHaveBeenCalledWith({
    data: expect.objectContaining({ id: 'a', title: 'Updated' }),
  })
  expect(within(dialog).getByRole('button', { name: 'Edit item' })).toBeTruthy()
  // The card behind the drawer is refreshed too.
  expect(
    await screen.findByRole('link', { hidden: true, name: 'Updated' }),
  ).toBeTruthy()
})

it('asks before discarding unsaved edits when switching items or closing', async () => {
  const { router } = await openApp({ signedIn: true })
  fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
  let dialog = await drawer('Alpha')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Edit item' }))
  fireEvent.change(within(dialog).getByLabelText('Title'), {
    target: { value: 'Unsaved' },
  })
  await navigatePanel(router, { item: 'b' })
  let confirm = await screen.findByRole('alertdialog', {
    name: 'Discard changes?',
  })
  expect(router.state.location.search).toEqual({ item: 'a' })
  fireEvent.click(within(confirm).getByRole('button', { name: 'Keep editing' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  dialog = await drawer('Alpha')
  expect(
    (within(dialog).getByLabelText('Title') as HTMLInputElement).value,
  ).toBe('Unsaved')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
  confirm = await screen.findByRole('alertdialog', { name: 'Discard changes?' })
  fireEvent.click(within(confirm).getByRole('button', { name: 'Discard' }))
  await waitForNoDrawer()
  expect(router.state.location.search).toEqual({})
  expect(router.history.location.pathname).toBe('/')
})

it('switches items without asking when the edit form is unchanged', async () => {
  const { router } = await openApp({ signedIn: true })
  fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
  const dialog = await drawer('Alpha')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Edit item' }))
  await navigatePanel(router, { item: 'b' })
  await drawer('Beta')
  expect(screen.queryByRole('alertdialog')).toBeNull()
})

it('opens Add item in a drawer and asks before discarding a draft', async () => {
  const { router } = await openApp({ signedIn: true })
  expect(screen.queryByLabelText('URL')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Add item' }))
  let dialog = await drawer('Add item')
  expect(router.state.location.search).toEqual({ add: true })
  expect(router.history.location.href).toBe('/')
  fireEvent.change(within(dialog).getByLabelText('URL'), {
    target: { value: 'https://example.com/' },
  })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
  let confirm = await screen.findByRole('alertdialog', {
    name: 'Discard changes?',
  })
  fireEvent.click(within(confirm).getByRole('button', { name: 'Keep editing' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  dialog = await drawer('Add item')
  // Route changes while drafting ask too.
  await navigatePanel(router, { item: 'a' })
  confirm = await screen.findByRole('alertdialog', { name: 'Discard changes?' })
  fireEvent.click(within(confirm).getByRole('button', { name: 'Discard' }))
  await drawer('Alpha')
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: 'Add item' })).toBeNull(),
  )
  expect(router.state.location.search).toEqual({ item: 'a' })
  await navigatePanel(router, { add: true })
  dialog = await drawer('Add item')
  expect((within(dialog).getByLabelText('URL') as HTMLInputElement).value).toBe(
    '',
  )
})

function deferred() {
  let resolve: () => void = () => undefined
  let reject: (error: Error) => void = () => undefined
  const promise = new Promise<void>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, reject, resolve }
}

async function tryLeavingPendingDrawer(
  router: Awaited<ReturnType<typeof openApp>>['router'],
  dialog: HTMLElement,
  search: { add: true } | { item: string },
) {
  const attempt = async (leave: () => unknown) => {
    await act(() => {
      leave()
    })
    expect(router.state.location.search).toEqual(search)
    expect(
      screen.queryByRole('alertdialog', { name: 'Discard changes?' }),
    ).toBeNull()
    expect(dialog.isConnected).toBe(true)
  }
  await attempt(() =>
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' })),
  )
  await attempt(() =>
    fireEvent.keyDown(dialog, { code: 'Escape', key: 'Escape' }),
  )
  await blockedBack(router)
  expect(router.state.location.search).toEqual(search)
  await attempt(() =>
    router.navigate({ search: { item: 'b' }, to: '/' } as never),
  )
}

it.each(['success', 'failure'] as const)(
  'blocks closing, Back and item switching until an add request settles with %s',
  async outcome => {
    const request = deferred()
    vi.mocked(addManualItem).mockImplementation(async () => {
      await request.promise
      return {
        duplicate: false,
        item: ownerItemFor(note('added', '')),
      }
    })
    const { router } = await openBrowserApp()
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }))
    const dialog = await drawer('Add item')
    fireEvent.change(within(dialog).getByLabelText('URL'), {
      target: { value: 'https://example.com/' },
    })
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Publish item' }),
    )
    await waitFor(() => expect(addManualItem).toHaveBeenCalledOnce())
    await tryLeavingPendingDrawer(router, dialog, { add: true })
    expect(router.history.location.href).toBe('/')
    await act(() => {
      if (outcome === 'success') {
        request.resolve()
      } else {
        request.reject(new Error('Save failed'))
      }
    })
    if (outcome === 'success') {
      await waitForNoDrawer()
      expect(router.state.location.search).toEqual({})
    } else {
      expect(await within(dialog).findByRole('alert')).toBeTruthy()
      expect(
        (within(dialog).getByLabelText('URL') as HTMLInputElement).value,
      ).toBe('https://example.com/')
      await act(() => router.history.back())
      const confirm = await screen.findByRole('alertdialog', {
        name: 'Discard changes?',
      })
      fireEvent.click(within(confirm).getByRole('button', { name: 'Discard' }))
      await waitForNoDrawer()
    }
  },
)

it.each(['success', 'failure'] as const)(
  'blocks closing, Back and item switching until an edit request settles with %s',
  async outcome => {
    const request = deferred()
    vi.mocked(saveItemEdits).mockImplementation(async () => {
      await request.promise
      items.a = { ...(items.a as GalleryItem), title: 'Updated' }
    })
    const { router } = await openBrowserApp()
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = await drawer('Alpha')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit item' }))
    fireEvent.change(within(dialog).getByLabelText('Title'), {
      target: { value: 'Updated' },
    })
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Save changes' }),
    )
    await waitFor(() => expect(saveItemEdits).toHaveBeenCalledOnce())
    await tryLeavingPendingDrawer(router, dialog, { item: 'a' })
    expect(router.history.location.pathname).toBe('/items/a')
    await act(() => {
      if (outcome === 'success') {
        request.resolve()
      } else {
        request.reject(new Error('Save failed'))
      }
    })
    if (outcome === 'success') {
      const updated = await drawer('Updated')
      expect(
        within(updated).getByRole('button', { name: 'Edit item' }),
      ).toBeTruthy()
      await act(() => router.history.back())
      await waitForNoDrawer()
    } else {
      expect(await within(dialog).findByRole('alert')).toBeTruthy()
      expect(
        (within(dialog).getByLabelText('Title') as HTMLInputElement).value,
      ).toBe('Updated')
      await act(() => router.history.back())
      const confirm = await screen.findByRole('alertdialog', {
        name: 'Discard changes?',
      })
      fireEvent.click(within(confirm).getByRole('button', { name: 'Discard' }))
      await waitForNoDrawer()
    }
  },
)

it.each(['visibility', 'delete'] as const)(
  'blocks navigation during a pending %s mutation and releases it after failure',
  async operation => {
    const request = deferred()
    vi.mocked(changeItemVisibility).mockReturnValue(request.promise)
    vi.mocked(permanentlyDeleteItem).mockReturnValue(request.promise)
    const { router } = await openBrowserApp()
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = await drawer('Alpha')
    if (operation === 'visibility') {
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Move to inbox' }),
      )
      await waitFor(() => expect(changeItemVisibility).toHaveBeenCalledOnce())
      await tryLeavingPendingDrawer(router, dialog, { item: 'a' })
    } else {
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Delete item' }),
      )
      fireEvent.click(
        await screen.findByRole('button', { name: 'Delete permanently' }),
      )
      await waitFor(() => expect(permanentlyDeleteItem).toHaveBeenCalledOnce())
      await blockedBack(router)
      await act(() => {
        router.navigate({ search: { item: 'b' }, to: '/' } as never)
      })
      expect(router.state.location.search).toEqual({ item: 'a' })
      expect(screen.getByRole('alertdialog').textContent).toContain('Deleting…')
    }
    await act(() => request.reject(new Error('Request failed')))
    expect(await screen.findByRole('alert')).toBeTruthy()
    if (operation === 'delete') {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    }
    await act(() => router.history.back())
    await waitForNoDrawer()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  },
)

it('closes after a pending delete succeeds without offering to discard or blocking its completion', async () => {
  const request = deferred()
  vi.mocked(permanentlyDeleteItem).mockReturnValue(request.promise)
  const { router } = await openBrowserApp()
  fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
  const dialog = await drawer('Alpha')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete item' }))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Delete permanently' }),
  )
  await waitFor(() => expect(permanentlyDeleteItem).toHaveBeenCalledOnce())
  await blockedBack(router)
  expect(router.state.location.search).toEqual({ item: 'a' })
  await act(() => request.resolve())
  await waitForNoDrawer()
  expect(router.state.location.search).toEqual({})
  expect(screen.queryByRole('alertdialog')).toBeNull()
})

describe('Share', () => {
  const share = vi.fn<(data: ShareData) => Promise<void>>()
  const writeText = vi.fn<(text: string) => Promise<void>>()
  beforeEach(() => {
    share.mockResolvedValue(undefined)
    writeText.mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: share,
    })
  })
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'share')
    Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('copies the item link from a card without opening the drawer', async () => {
    const { router } = await openApp({ url: '/?q=alpha' })
    const card = screen.getByRole('link', { name: 'Alpha' })
    const article = card.closest('article') as HTMLElement
    fireEvent.click(within(article).getByRole('button', { name: 'Copy link' }))
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/items/a`)
    await act(() => Promise.resolve())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(router.state.location.search).toEqual({ q: 'alpha' })
    expect(router.history.location.href).toBe('/?q=alpha')
  })

  it.each([
    ['visitors', false],
    ['the owner', true],
  ])(
    'shares the canonical item URL from the drawer on touch devices, for %s',
    async (_, signedIn) => {
      setViewport(DESKTOP_WIDTH, { coarse: true })
      await openApp({ signedIn })
      fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
      const dialog = await drawer('Alpha')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Share' }))
      expect(share).toHaveBeenCalledWith({
        title: 'Alpha',
        url: `${window.location.origin}/items/a`,
      })
    },
  )

  it.each([
    ['visitors', false],
    ['the owner', true],
  ])(
    'shows Copy link on the full page of a published item, for %s',
    async (_, signedIn) => {
      await openApp({ signedIn, url: '/items/a' })
      expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy()
    },
  )

  it('never shows Share or Copy link on inbox items, in the drawer or the full page', async () => {
    inbox.add('a')
    const { view } = await openApp({ signedIn: true, url: '/?item=a' })
    const dialog = await drawer('Alpha')
    expect(
      within(dialog).getByRole('button', { name: 'Edit item' }),
    ).toBeTruthy()
    expect(
      within(dialog).queryByRole('button', { name: SHARE_NAME }),
    ).toBeNull()
    view.unmount()
    await openApp({ signedIn: true, url: '/items/a' })
    expect(
      screen.getByRole('heading', { level: 1, name: 'Alpha' }),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: SHARE_NAME })).toBeNull()
  })
})

describe('item page head', () => {
  function headTags(router: Awaited<ReturnType<typeof openApp>>['router']) {
    const match = router.state.matches.find(
      ({ routeId }) => routeId === '/items/$id',
    )
    return Object.fromEntries(
      (match?.meta ?? []).map(tag => {
        const { content, name, property, title } = tag as Partial<
          Record<string, string>
        >
        return title ? ['title', title] : [property ?? name, content]
      }),
    )
  }

  it('serves Open Graph and Twitter tags with absolute URLs for published items', async () => {
    items.a = {
      ...(items.a as GalleryItem),
      image: { height: 630, url: '/media/k/a.png', width: 1200 },
      type: 'image',
    }
    const { router } = await openApp({ url: '/items/a' })
    expect(headTags(router)).toMatchObject({
      'og:image': 'https://taste.example/media/k/a.png',
      'og:image:height': '630',
      'og:image:width': '1200',
      'og:title': 'Alpha',
      'og:url': 'https://taste.example/items/a',
      title: 'Alpha · Taste',
      'twitter:card': 'summary_large_image',
    })
  })

  it('serves a description for a published link with no description', async () => {
    items.a = {
      ...(items.a as GalleryItem),
      description: '',
      note: null,
      sourceUrl: 'https://blog.example/grids',
      type: 'link',
    }
    const { router } = await openApp({ url: '/items/a' })
    expect(headTags(router)).toMatchObject({
      description: 'https://blog.example/grids',
      'og:description': 'https://blog.example/grids',
      'og:title': 'Alpha',
      'og:url': 'https://taste.example/items/a',
    })
  })

  it('leaves the image out for notes', async () => {
    const { router } = await openApp({ url: '/items/a' })
    const tags = headTags(router)
    expect(tags['og:url']).toBe('https://taste.example/items/a')
    expect(tags['og:image']).toBeUndefined()
    expect(tags['twitter:card']).toBe('summary')
  })

  it('serves no share tags for inbox items', async () => {
    inbox.add('a')
    const { router } = await openApp({ signedIn: true, url: '/items/a' })
    expect(headTags(router)).toEqual({ title: 'Alpha · Taste' })
  })
})
