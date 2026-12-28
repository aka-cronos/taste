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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Owner } from '@/lib/auth/owner'
import { getBootstrap } from '@/lib/bootstrap'
import {
  getItemCollections,
  setCollectionMembership,
} from '@/lib/collections/server'
import { addManualItem } from '@/lib/items/add'
import { editItemSchema, itemIdSchema } from '@/lib/items/edit-input'
import { publishInbox } from '@/lib/items/inbox-server'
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
import { endSession } from '@/lib/query-client'
import { Route as RootRoute } from '@/routes/__root'
import { Route as GalleryRoute } from '@/routes/index'
import { Route as ItemRoute } from '@/routes/items/$id'
import { deferred, elementOf, stubClipboard } from '@/test/dom'
import { filesOf } from '@/test/item-files'
import { ownerItemFor } from '@/test/owner-item'
import { renderAppRoute, stubBootstrap } from '@/test/router'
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
  return items[itemIdSchema.parse(options?.data).id]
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
  vi.mocked(getItemCollections).mockResolvedValue([])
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
  vi.useRealTimers()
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

function openApp({
  history,
  signedIn = false,
  url = '/',
}: {
  history?: RouterHistory
  signedIn?: boolean
  url?: string
}) {
  stubBootstrap({ owner: signedIn ? owner : null })
  return renderAppRoute({
    history,
    root: {
      beforeLoad: RootRoute.options.beforeLoad,
      component: RootRoute.options.component,
    },
    routes: { '/': GalleryRoute.options, '/items/$id': ItemRoute.options },
    url,
  })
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
    })
  })
}

const offline = () => Promise.reject(new Error('Offline'))

type AppRouter = Awaited<ReturnType<typeof openApp>>['router']

/** Refetches one of the owner's queries for item `a` and renders the result. */
async function refetch(router: AppRouter, query: 'item' | 'item-collections') {
  await act(async () => {
    await router.options.context.queryClient.refetchQueries({
      queryKey: ['owner', owner.email, query, 'a'],
    })
    // Query observers are told on a timer.
    await new Promise(resolve => setTimeout(resolve))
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
    const data = editItemSchema.parse(options?.data)
    items.a = { ...note('a', 'Alpha'), title: data.title }
    return Promise.resolve(ownerItemFor(items.a))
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
    elementOf(HTMLInputElement, within(dialog).getByLabelText('Title')).value,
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
  expect(
    elementOf(HTMLInputElement, within(dialog).getByLabelText('URL')).value,
  ).toBe('')
})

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
  await attempt(() => router.navigate({ search: { item: 'b' }, to: '/' }))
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
        elementOf(HTMLInputElement, within(dialog).getByLabelText('URL')).value,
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
      items.a = { ...note('a', 'Alpha'), title: 'Updated' }
      return ownerItemFor(items.a)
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
        elementOf(HTMLInputElement, within(dialog).getByLabelText('Title'))
          .value,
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
        router.navigate({ search: { item: 'b' }, to: '/' })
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

describe('from the card', () => {
  const closeDrawer = async (dialog: HTMLElement) => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitForNoDrawer()
  }
  /** Lets everything the page has loaded so far get older than 30 seconds. */
  const growStale = () => {
    vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ['Date'] })
  }

  it('shows the item at once while the full one is on its way', async () => {
    items.a = {
      ...note('a', 'Alpha'),
      ...filesOf({
        displayUrl: '/media/a/display',
        height: 1200,
        kind: 'image',
        placeholder: 'data:image/webp;base64,UklGRg==',
        previewUrl: '/media/a/preview',
        url: '/media/a',
        width: 900,
      }),
      type: 'image',
    }
    vi.mocked(getGalleryItem).mockReturnValue(new Promise(() => undefined))
    await openApp({})
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = await drawer('Alpha')
    expect(within(dialog).getByText('Alpha description')).toBeTruthy()
    expect(within(dialog).getByText('Alpha note')).toBeTruthy()
    expect(
      within(dialog).getByRole('button', { name: SHARE_NAME }),
    ).toBeTruthy()
    expect(dialog.querySelector('img[src="/media/a/preview"]')).toBeTruthy()
    expect(
      within(dialog).getByRole('img', { name: 'Alpha' }).getAttribute('src'),
    ).toBe('/media/a/display')
    expect(within(dialog).queryByText('Loading…')).toBeNull()
  })

  it('adds the owner’s collections and editor once the full item loads', async () => {
    const request = deferred()
    vi.mocked(getOwnerItem).mockImplementation(async options => {
      await request.promise
      const item = itemFor(options)
      return item ? ownerItemFor(item) : null
    })
    await openApp({ signedIn: true })
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = await drawer('Alpha')
    expect(within(dialog).getByText('Alpha description')).toBeTruthy()
    expect(
      within(dialog).queryByRole('button', { name: 'Edit item' }),
    ).toBeNull()
    expect(within(dialog).queryByText('Collections')).toBeNull()
    await act(() => request.resolve())
    expect(
      await within(dialog).findByRole('button', { name: 'Edit item' }),
    ).toBeTruthy()
    expect(within(dialog).getByText('Collections')).toBeTruthy()
  })

  it('says so when the item is gone since the list loaded', async () => {
    const request = deferred<GalleryItem | null>()
    vi.mocked(getGalleryItem).mockReturnValue(request.promise)
    await openApp({})
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    await drawer('Alpha')
    await act(() => request.resolve(null))
    const dialog = await drawer('Item not found')
    expect(
      within(dialog).getByText('This item is no longer available.'),
    ).toBeTruthy()
    expect(within(dialog).queryByText('Alpha description')).toBeNull()
  })

  it('opens and closes without asking for the list or its tags again', async () => {
    await openApp({})
    growStale()
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    await closeDrawer(await drawer('Alpha'))
    expect(listGallery).toHaveBeenCalledOnce()
    expect(listGalleryTags).toHaveBeenCalledOnce()
  })

  it('asks for the list and its tags again when a filter changes', async () => {
    const { router } = await openApp({ url: '/?type=note' })
    await act(() => router.navigate({ search: {}, to: '/' }))
    expect(listGallery).toHaveBeenCalledTimes(2)
    growStale()
    // A list that was loaded before, which only its age makes load again.
    await act(() => router.navigate({ search: { type: 'note' }, to: '/' }))
    await waitFor(() => expect(listGallery).toHaveBeenCalledTimes(3))
    expect(listGalleryTags).toHaveBeenCalledTimes(2)
  })

  it('opens without waiting to check who is signed in', async () => {
    await openApp({})
    growStale()
    vi.mocked(getBootstrap).mockReturnValue(new Promise(() => undefined))
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    expect(await drawer('Alpha')).toBeTruthy()
    expect(getBootstrap).toHaveBeenCalledTimes(2)
  })

  it('drops the owner’s tools when that check finds them signed out', async () => {
    await openApp({ signedIn: true })
    growStale()
    stubBootstrap({ owner: null })
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = await drawer('Alpha')
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { hidden: true, name: 'Add item' }),
      ).toBeNull(),
    )
    expect(
      within(dialog).queryByRole('button', { name: 'Edit item' }),
    ).toBeNull()
  })
})

describe('when loading the full item fails', () => {
  const refetchItem = (router: AppRouter) => refetch(router, 'item')
  const titleField = (dialog: HTMLElement) =>
    elementOf(HTMLInputElement, within(dialog).getByLabelText('Title'))

  it('keeps unsaved edits through a failed refetch and the next good one', async () => {
    const { router } = await openApp({ signedIn: true })
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = await drawer('Alpha')
    fireEvent.click(
      await within(dialog).findByRole('button', { name: 'Edit item' }),
    )
    const field = titleField(dialog)
    fireEvent.change(field, { target: { value: 'Unsaved' } })

    vi.mocked(getOwnerItem).mockImplementationOnce(offline)
    await refetchItem(router)
    expect(getOwnerItem).toHaveBeenCalledTimes(2)
    expect(await drawer('Alpha')).toBe(dialog)
    expect(titleField(dialog)).toBe(field)
    expect(field.value).toBe('Unsaved')

    items.a = { ...note('a', 'Alpha'), description: 'Changed elsewhere' }
    await refetchItem(router)
    expect(
      await within(dialog).findByDisplayValue('Changed elsewhere'),
    ).toBeTruthy()
    expect(titleField(dialog)).toBe(field)
    expect(field.value).toBe('Unsaved')
  })

  it('says so when only the card’s data was there', async () => {
    const request = deferred()
    vi.mocked(getOwnerItem).mockImplementation(async () => {
      await request.promise
      return null
    })
    await openApp({ signedIn: true })
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    await drawer('Alpha')
    await act(() => request.reject(new Error('Offline')))
    const dialog = await drawer('Could not load the item')
    expect(within(dialog).getByText('Please try again.')).toBeTruthy()
    expect(within(dialog).queryByText('Alpha description')).toBeNull()
  })

  it('says so when nothing was there', async () => {
    vi.mocked(getOwnerItem).mockImplementation(offline)
    const { router } = await openApp({ signedIn: true })
    await navigatePanel(router, { item: 'unlisted' })
    const dialog = await drawer('Could not load the item')
    expect(within(dialog).queryByText('Loading…')).toBeNull()
  })

  it('shows the saved values when the refetch after a save fails', async () => {
    vi.mocked(saveItemEdits).mockImplementation(options => {
      const { id, ...changes } = editItemSchema.parse(options?.data)
      vi.mocked(getOwnerItem).mockImplementation(offline)
      return Promise.resolve(
        ownerItemFor(
          { ...note(id, changes.title), ...changes },
          {
            creditAuthor: changes.creditAuthor || null,
            creditUrl: changes.creditUrl || null,
          },
        ),
      )
    })
    await openApp({ signedIn: true })
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = await drawer('Alpha')
    fireEvent.click(
      await within(dialog).findByRole('button', { name: 'Edit item' }),
    )
    fireEvent.change(titleField(dialog), { target: { value: 'Updated' } })
    fireEvent.change(within(dialog).getByLabelText('Description'), {
      target: { value: 'Updated description' },
    })
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Save changes' }),
    )
    await waitFor(() =>
      expect(vi.mocked(getOwnerItem).mock.calls.length).toBeGreaterThan(1),
    )
    expect(await drawer('Updated')).toBe(dialog)
    expect(within(dialog).getByText('Updated description')).toBeTruthy()
    // Editing again starts from what was saved.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit item' }))
    expect(titleField(dialog).value).toBe('Updated')
  })
})

describe('when a refetch fails on the full item page', () => {
  it('shows the saved values after a save', async () => {
    vi.mocked(saveItemEdits).mockImplementation(options => {
      const { title } = editItemSchema.parse(options?.data)
      vi.mocked(getOwnerItem).mockImplementation(offline)
      return Promise.resolve(ownerItemFor(note('a', title)))
    })
    const { router } = await openApp({ signedIn: true, url: '/items/a' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Updated' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(saveItemEdits).toHaveBeenCalled())
    await waitFor(() =>
      expect(router.options.context.queryClient.isMutating()).toBe(0),
    )
    expect(
      screen.getByRole('heading', { level: 1, name: 'Updated' }),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Edit item' })).toBeTruthy()
  })

  it('keeps unsaved edits after a collection change', async () => {
    vi.mocked(getItemCollections).mockResolvedValue([
      { id: 'posters', member: true, name: 'Posters' },
    ])
    vi.mocked(setCollectionMembership).mockImplementation(() => {
      vi.mocked(getOwnerItem).mockImplementation(offline)
      return Promise.resolve()
    })
    const { router } = await openApp({ signedIn: true, url: '/items/a' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Unsaved' },
    })
    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove from Posters' }),
    )
    await waitFor(() => expect(setCollectionMembership).toHaveBeenCalled())
    await waitFor(() =>
      expect(router.options.context.queryClient.isMutating()).toBe(0),
    )
    expect(
      elementOf(HTMLInputElement, screen.getByLabelText('Title')).value,
    ).toBe('Unsaved')
  })
})

describe('when loading an item’s collections fails', () => {
  const loadError = 'Could not load the collections. Please try again.'

  it('keeps the loaded field through a failed refetch', async () => {
    vi.mocked(getItemCollections).mockResolvedValue([
      { id: 'posters', member: true, name: 'Posters' },
    ])
    const { router } = await openApp({ signedIn: true })
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = await drawer('Alpha')
    expect(await within(dialog).findByText('Posters')).toBeTruthy()
    vi.mocked(getItemCollections).mockImplementation(offline)
    await refetch(router, 'item-collections')
    expect(getItemCollections).toHaveBeenCalledTimes(2)
    expect(within(dialog).getByText('Posters')).toBeTruthy()
    expect(within(dialog).queryByText(loadError)).toBeNull()
  })

  it('shows a saved change when the refetch after it fails', async () => {
    vi.mocked(getItemCollections).mockResolvedValue([
      { id: 'posters', member: true, name: 'Posters' },
    ])
    vi.mocked(setCollectionMembership).mockImplementation(() => {
      vi.mocked(getItemCollections).mockImplementation(offline)
      return Promise.resolve()
    })
    const { router } = await openApp({ signedIn: true })
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = await drawer('Alpha')
    fireEvent.click(
      await within(dialog).findByRole('button', {
        name: 'Remove from Posters',
      }),
    )
    await waitFor(() =>
      expect(vi.mocked(getItemCollections).mock.calls.length).toBeGreaterThan(
        1,
      ),
    )
    await waitFor(() =>
      expect(router.options.context.queryClient.isMutating()).toBe(0),
    )
    expect(within(dialog).getByLabelText('Collections')).toBeTruthy()
    expect(within(dialog).queryByText('Posters')).toBeNull()
  })

  it('says so when they never loaded', async () => {
    vi.mocked(getItemCollections).mockImplementation(offline)
    await openApp({ signedIn: true })
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = await drawer('Alpha')
    expect(await within(dialog).findByText(loadError)).toBeTruthy()
  })
})

/**
 * A refresh that began before a change can answer just as the change does. Its
 * old data is harmful only when it lands between the write of the saved values
 * and the refresh that follows, so each lead, in microtasks, is tried.
 */
describe.each(Array.from({ length: 8 }, (_, lead) => lead))(
  'when an older refresh answers %i microtasks before a change',
  lead => {
    async function answerBoth(
      older: { resolve: () => void },
      change: { resolve: () => void },
      router: AppRouter,
    ) {
      await act(async () => {
        older.resolve()
        for (let tick = 0; tick < lead; tick += 1) {
          // biome-ignore lint/performance/noAwaitInLoops: each turn is one microtask
          await Promise.resolve()
        }
        change.resolve()
      })
      await waitFor(() =>
        expect(router.options.context.queryClient.isMutating()).toBe(0),
      )
    }

    it('keeps the saved item', async () => {
      const older = deferred()
      const change = deferred()
      vi.mocked(saveItemEdits).mockImplementation(async () => {
        await change.promise
        return ownerItemFor(note('a', 'Updated'))
      })
      const { router } = await openApp({ signedIn: true })
      fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
      const dialog = await drawer('Alpha')
      fireEvent.click(
        await within(dialog).findByRole('button', { name: 'Edit item' }),
      )
      fireEvent.change(within(dialog).getByLabelText('Title'), {
        target: { value: 'Updated' },
      })
      vi.mocked(getOwnerItem)
        .mockImplementation(offline)
        .mockImplementationOnce(async () => {
          await older.promise
          return ownerItemFor(note('a', 'Alpha'))
        })
      const refreshed = refetch(router, 'item')
      await waitFor(() => expect(getOwnerItem).toHaveBeenCalledTimes(2))
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Save changes' }),
      )
      await waitFor(() => expect(saveItemEdits).toHaveBeenCalled())
      await answerBoth(older, change, router)
      await refreshed
      // The refresh after the save ran, and failed.
      expect(vi.mocked(getOwnerItem).mock.calls.length).toBeGreaterThan(2)
      expect(within(dialog).queryByText('Alpha')).toBeNull()
      expect(await drawer('Updated')).toBe(dialog)
    })

    it('keeps the changed collections', async () => {
      const older = deferred()
      const change = deferred()
      const posters = [{ id: 'posters', member: true, name: 'Posters' }]
      vi.mocked(getItemCollections).mockResolvedValue(posters)
      vi.mocked(setCollectionMembership).mockImplementation(
        () => change.promise,
      )
      const { router } = await openApp({ signedIn: true })
      fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
      const dialog = await drawer('Alpha')
      const removePosters = await within(dialog).findByRole('button', {
        name: 'Remove from Posters',
      })
      vi.mocked(getItemCollections)
        .mockImplementation(offline)
        .mockImplementationOnce(async () => {
          await older.promise
          return posters
        })
      const refreshed = refetch(router, 'item-collections')
      await waitFor(() => expect(getItemCollections).toHaveBeenCalledTimes(2))
      fireEvent.click(removePosters)
      await waitFor(() => expect(setCollectionMembership).toHaveBeenCalled())
      await answerBoth(older, change, router)
      await refreshed
      expect(getItemCollections).toHaveBeenCalledTimes(3)
      expect(within(dialog).queryByText('Posters')).toBeNull()
    })
  },
)

describe('while the refresh after a stored change is still running', () => {
  /** Holds what a refresh loads next for the item's collections. */
  function holdRefresh() {
    const refresh = deferred()
    vi.mocked(getItemCollections).mockImplementation(async () => {
      await refresh.promise
      return []
    })
    return refresh
  }

  function storeTitles() {
    vi.mocked(saveItemEdits).mockImplementation(options => {
      const { title } = editItemSchema.parse(options?.data)
      items.a = note('a', title)
      return Promise.resolve(ownerItemFor(items.a))
    })
  }

  async function saveTitle(title: string) {
    fireEvent.click(await screen.findByRole('button', { name: 'Edit item' }))
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: title },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('heading', { name: title })).toBeTruthy()
  }

  async function openLoadedDrawer() {
    const { router } = await openApp({ signedIn: true })
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = await drawer('Alpha')
    await within(dialog).findByText('No collections yet.', { exact: false })
    return { dialog, queryClient: router.options.context.queryClient, router }
  }

  it('closes the form and then the drawer once the saved title shows', async () => {
    storeTitles()
    const { dialog, queryClient, router } = await openLoadedDrawer()
    const refresh = holdRefresh()
    await saveTitle('Updated')
    expect(within(dialog).queryByLabelText('Title')).toBeNull()
    expect(queryClient.isMutating()).toBe(1)

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitForNoDrawer()
    expect(queryClient.isMutating()).toBe(1)

    await act(() => refresh.resolve())
    await waitFor(() => expect(queryClient.isMutating()).toBe(0))
    expect(router.state.location.search).toEqual({})
    expect(await screen.findByRole('link', { name: 'Updated' })).toBeTruthy()
  })

  it.each([
    ['Move to inbox', 'Publish item'],
    ['Publish item', 'Move to inbox'],
  ])('closes after "%s" once its result shows', async (action, next) => {
    if (action === 'Publish item') {
      inbox.add('a')
    }
    vi.mocked(changeItemVisibility).mockImplementation(() => {
      inbox.add('a')
      return Promise.resolve()
    })
    vi.mocked(publishInbox).mockImplementation(() => {
      inbox.delete('a')
      return Promise.resolve(1)
    })
    const { dialog, queryClient } = await openLoadedDrawer()
    const refresh = holdRefresh()
    fireEvent.click(within(dialog).getByRole('button', { name: action }))
    expect(
      await within(dialog).findByRole('button', { name: next }),
    ).toBeTruthy()
    expect(queryClient.isMutating()).toBe(1)

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitForNoDrawer()
    await act(() => refresh.resolve())
    await waitFor(() => expect(queryClient.isMutating()).toBe(0))
  })

  it('edits, saves and publishes the item again after reopening it', async () => {
    inbox.add('a')
    storeTitles()
    vi.mocked(publishInbox).mockResolvedValue(1)
    const { dialog, queryClient, router } = await openLoadedDrawer()
    const refresh = holdRefresh()
    await saveTitle('First')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitForNoDrawer()

    await navigatePanel(router, { item: 'a' })
    await drawer('First')
    await saveTitle('Second')
    expect(saveItemEdits).toHaveBeenCalledTimes(2)
    const reopened = await drawer('Second')
    fireEvent.click(within(reopened).getByRole('button', { name: 'Close' }))
    await waitForNoDrawer()

    await navigatePanel(router, { item: 'a' })
    await drawer('Second')
    fireEvent.click(screen.getByRole('button', { name: 'Publish item' }))
    await waitFor(() => expect(publishInbox).toHaveBeenCalledOnce())

    await act(() => refresh.resolve())
    await waitFor(() => expect(queryClient.isMutating()).toBe(0))
    expect(await drawer('Second')).toBeTruthy()
  })

  it('stays where the owner went after saving on the full item page', async () => {
    storeTitles()
    const { router } = await openApp({
      signedIn: true,
      url: '/items/a?edit=true',
    })
    const { queryClient } = router.options.context
    await screen.findByText('No collections yet.', { exact: false })
    const refresh = holdRefresh()
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Updated' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('heading', { name: 'Updated' })).toBeTruthy()
    await waitFor(() => expect(router.state.location.search).toEqual({}))

    fireEvent.click(screen.getByRole('link', { name: 'Gallery' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(queryClient.isMutating()).toBe(1)
    await act(() => refresh.resolve())
    await waitFor(() => expect(queryClient.isMutating()).toBe(0))
    expect(router.state.location.pathname).toBe('/')
  })
})

describe('when the owner signs out while a change saves', () => {
  it('does not store the saved item again', async () => {
    const change = deferred()
    vi.mocked(saveItemEdits).mockImplementation(async () => {
      await change.promise
      return ownerItemFor(note('a', 'Updated'))
    })
    const { router } = await openApp({ signedIn: true })
    const { queryClient } = router.options.context
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = await drawer('Alpha')
    fireEvent.click(
      await within(dialog).findByRole('button', { name: 'Edit item' }),
    )
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Save changes' }),
    )
    await waitFor(() => expect(saveItemEdits).toHaveBeenCalled())
    stubBootstrap({ owner: null })
    await act(() => endSession(queryClient, router))
    await act(() => change.resolve())
    await waitFor(() => expect(queryClient.isMutating()).toBe(0))
    expect(
      queryClient.getQueryData(['owner', owner.email, 'item', 'a']),
    ).toBeUndefined()
  })

  it('does not store the changed collections again', async () => {
    const change = deferred()
    vi.mocked(getItemCollections).mockResolvedValue([
      { id: 'posters', member: true, name: 'Posters' },
    ])
    vi.mocked(setCollectionMembership).mockImplementation(() => change.promise)
    const { router } = await openApp({ signedIn: true })
    const { queryClient } = router.options.context
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = await drawer('Alpha')
    fireEvent.click(
      await within(dialog).findByRole('button', {
        name: 'Remove from Posters',
      }),
    )
    await waitFor(() => expect(setCollectionMembership).toHaveBeenCalled())
    stubBootstrap({ owner: null })
    await act(() => endSession(queryClient, router))
    await act(() => change.resolve())
    await waitFor(() => expect(queryClient.isMutating()).toBe(0))
    expect(
      queryClient.getQueryData(['owner', owner.email, 'item-collections', 'a']),
    ).toBeUndefined()
  })
})

describe('Share', () => {
  const share = vi.fn<(data: ShareData) => Promise<void>>()
  const writeText = vi.fn<(text: string) => Promise<void>>()
  beforeEach(() => {
    share.mockResolvedValue(undefined)
    writeText.mockResolvedValue(undefined)
    stubClipboard(writeText, { share })
  })

  it('copies the item link from a card without opening the drawer', async () => {
    const { router } = await openApp({ url: '/?q=alpha' })
    const card = screen.getByRole('link', { name: 'Alpha' })
    const article = elementOf(HTMLElement, card.closest('article'))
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
        const { content, name, property, title } = tag ?? {}
        return title ? ['title', title] : [property ?? name, content]
      }),
    )
  }

  it('serves Open Graph and Twitter tags with absolute URLs for published items', async () => {
    items.a = {
      ...note('a', 'Alpha'),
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
      ...note('a', 'Alpha'),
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
