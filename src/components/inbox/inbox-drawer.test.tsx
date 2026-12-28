import { focusManager } from '@tanstack/react-query'
import type { RouterHistory } from '@tanstack/react-router'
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
import type { Owner } from '@/lib/auth/owner'
import { getBootstrap } from '@/lib/bootstrap'
import {
  editItemSchema,
  inboxSelectionSchema,
  itemIdSchema,
} from '@/lib/items/edit-input'
import {
  deleteInbox,
  discardInbox,
  getInbox,
  publishInbox,
} from '@/lib/items/inbox-server'
import {
  getOwnerItem,
  getOwnerTags,
  saveItemEdits,
} from '@/lib/items/manage-server'
import type { OwnerItem } from '@/lib/items/model'
import { Route as RootRoute } from '@/routes/__root'
import { Route as InboxRoute } from '@/routes/inbox'
import { Route as ItemRoute } from '@/routes/items/$id'
import { stubCarouselLayout } from '@/test/carousel'
import { deferred, elementOf } from '@/test/dom'
import { filesOf } from '@/test/item-files'
import { ownerItemFor } from '@/test/owner-item'
import { stubPlayback } from '@/test/playback'
import {
  createAppRouter,
  hydrateRouter,
  renderRouter,
  stubBootstrap,
} from '@/test/router'

vi.mock('sonner', () => ({ toast: { success: vi.fn() } }))
vi.mock('@/lib/collections/server', async () =>
  (await import('@/test/collections-server')).createCollectionsServerFake(),
)
vi.mock('@/lib/items/inbox-server', () => ({
  deleteInbox: vi.fn(),
  discardInbox: vi.fn(),
  getInbox: vi.fn(),
  publishInbox: vi.fn(),
}))
vi.mock('@/lib/items/manage-server', () => ({
  changeItemVisibility: vi.fn(),
  getOwnerItem: vi.fn(),
  getOwnerTags: vi.fn(),
  permanentlyDeleteItem: vi.fn(),
  saveItemEdits: vi.fn(),
}))
vi.mock('@/lib/items/server', () => ({ getGalleryItem: vi.fn() }))
vi.mock('@/lib/request-origin', () => ({
  getRequestOrigin: () => 'https://taste.example',
}))

const owner: Owner = { email: 'owner@example.com', image: null, name: 'Owner' }
const DISCARD_COPY =
  /Taste remembers the source so agents won't save it again\. You can undo that in Discarded\./u

const PREVIEW = /^Preview \d+ files$/u

/** The stored items, in inbox order. */
let stored: OwnerItem[]

function saved(id: string, title: string) {
  return ownerItemFor(
    {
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
    },
    { origin: 'agent', status: 'inbox' },
  )
}

function idOf(options: { data?: unknown } | undefined) {
  return itemIdSchema.parse(options?.data).id
}

beforeEach(() => {
  vi.resetAllMocks()
  stored = [saved('a', 'Alpha'), saved('b', 'Beta'), saved('c', 'Gamma')]
  vi.mocked(getInbox).mockImplementation(() => {
    const items = stored.filter(item => item.status === 'inbox')
    return Promise.resolve({ count: items.length, items })
  })
  vi.mocked(getOwnerTags).mockResolvedValue([])
  vi.mocked(getOwnerItem).mockImplementation(options =>
    Promise.resolve(stored.find(item => item.id === idOf(options)) ?? null),
  )
  vi.mocked(publishInbox).mockImplementation(options => {
    const { ids } = inboxSelectionSchema.parse(options?.data)
    stored = stored.map(item =>
      ids.includes(item.id) ? { ...item, status: 'published' } : item,
    )
    return Promise.resolve(ids.length)
  })
  vi.mocked(discardInbox).mockImplementation(options => {
    const { ids } = inboxSelectionSchema.parse(options?.data)
    stored = stored.filter(item => !ids.includes(item.id))
    return Promise.resolve(ids.length)
  })
  vi.mocked(deleteInbox).mockImplementation(options => {
    const { ids } = inboxSelectionSchema.parse(options?.data)
    stored = stored.filter(item => !ids.includes(item.id))
    return Promise.resolve(ids.length)
  })
})
afterEach(() => {
  cleanup()
  focusManager.setFocused(undefined)
  vi.useRealTimers()
})

interface InboxLocation {
  history?: RouterHistory
  url?: string
}

function createInboxRouter({ history, url = '/inbox' }: InboxLocation = {}) {
  stubBootstrap({ inboxCount: 3, owner })
  return createAppRouter({
    history,
    root: { beforeLoad: RootRoute.options.beforeLoad },
    routes: {
      '/': {},
      '/inbox': InboxRoute.options,
      '/inbox/discarded': {},
      '/items/$id': ItemRoute.options,
    },
    url,
  })
}

async function openInbox(location?: InboxLocation) {
  const router = createInboxRouter(location)
  const view = await renderRouter(router)
  return { router, view }
}

function drawer(name: string) {
  return screen.findByRole('dialog', { name })
}

/** An item's drawer once it has the owner's tools. */
async function loadedDrawer(name: string) {
  const dialog = within(await drawer(name))
  await dialog.findByRole('button', { name: 'Publish item' })
  return dialog
}

async function openItem(name: string) {
  fireEvent.click(screen.getByRole('link', { name }))
  return await loadedDrawer(name)
}

/** Lets everything the page has loaded so far get older than 30 seconds. */
function growStale() {
  vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ['Date'] })
}

async function waitForNoDrawer() {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}

function select(name: string) {
  fireEvent.click(screen.getByRole('checkbox', { name: `Select ${name}` }))
}

function isSelected(name: string) {
  return (
    screen
      .getByRole('checkbox', { name: `Select ${name}` })
      .getAttribute('aria-checked') === 'true'
  )
}

async function confirmDiscard() {
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Discard 1 item?',
  })
  expect(within(dialog).getByText(DISCARD_COPY)).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Discard' }))
}

it('opens an item in a drawer over the inbox with the item URL in the address bar', async () => {
  const { router } = await openInbox()
  const dialog = await openItem('Alpha')
  expect(router.history.location.pathname).toBe('/items/a')
  expect(router.state.location.pathname).toBe('/inbox')
  expect(router.state.location.search).toEqual({ item: 'a' })
  expect(dialog.getByRole('button', { name: 'Publish item' })).toBeTruthy()
  expect(dialog.getByRole('button', { name: 'Discard item' })).toBeTruthy()
  expect(dialog.getByRole('button', { name: 'Delete item' })).toBeTruthy()
})

it('shows the preview in the list and the display version in the drawer', async () => {
  stored = [
    {
      ...saved('a', 'Alpha'),
      ...filesOf({
        displayUrl: '/media/k/a/display',
        height: 1200,
        kind: 'image',
        originalBytes: 4_200_000,
        previewUrl: '/media/k/a/preview',
        url: '/media/k/a',
        width: 900,
      }),
      type: 'image',
    },
  ]
  await openInbox()
  expect(document.querySelector('li img')?.getAttribute('src')).toBe(
    '/media/k/a/preview',
  )
  const dialog = await openItem('Alpha')
  const image = dialog.getByRole('img', { name: 'Alpha' })
  expect(image.getAttribute('src')).toBe('/media/k/a/display')
  fireEvent.click(
    dialog.getByRole('button', { name: 'Load original (4.2 MB)' }),
  )
  expect(image.getAttribute('src')).toBe('/media/k/a')
})

it('counts the files of an item and previews them all from its thumbnail', async () => {
  stubPlayback()
  stubCarouselLayout()
  const file = { height: 90, width: 120 }
  const clip = { ...file, kind: 'video' as const, url: '/media/k/clip' }
  const image = { ...file, kind: 'image' as const, url: '/media/k/image' }
  stored = [
    { ...saved('a', 'Alpha'), ...filesOf(clip, image), type: 'image' },
    { ...saved('b', 'Beta'), ...filesOf(image), type: 'image' },
  ]
  await openInbox()
  const preview = screen.getByRole('link', { name: PREVIEW })
  expect(within(preview).getByText('1/2')).toBeTruthy()
  fireEvent.click(preview)
  const dialog = await drawer('Alpha')
  const files = within(dialog).getByRole('region', { name: 'Files' })
  expect(files.querySelectorAll('[data-slot="carousel-item"]')).toHaveLength(2)
  expect(files.querySelector('video')?.controls).toBe(false)
  expect(
    within(files).getByRole('button', { name: 'Pause Alpha' }),
  ).toBeTruthy()
  expect(
    await within(dialog).findByRole('button', { name: 'Publish item' }),
  ).toBeTruthy()
})

it('opens the drawer from a click before hydration, then masks the link', async () => {
  let servedHref = ''
  const { container, errors } = await hydrateRouter(createInboxRouter, html => {
    const link = within(html).getByRole('link', { name: 'Alpha' })
    // Nothing handles the click yet: the browser follows the served href.
    expect(fireEvent.click(link)).toBe(true)
    servedHref = link.getAttribute('href') ?? ''
  })
  expect(servedHref).toBe('/inbox?item=a')
  expect(errors).toEqual([])
  expect(
    within(container).getByRole('link', { name: 'Alpha' }).getAttribute('href'),
  ).toBe('/items/a')
  container.remove()
  await openInbox({ url: servedHref })
  expect(await drawer('Alpha')).toBeTruthy()
})

it('restores the drawer from a linked inbox URL and ignores a malformed one', async () => {
  const { view } = await openInbox({ url: '/inbox?item=b' })
  expect(await drawer('Beta')).toBeTruthy()
  view.unmount()
  await openInbox({ url: '/inbox?item=%5B1%5D' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('link', { name: 'Alpha' })).toBeTruthy()
})

it('shows the same item on its full page after reloading an open drawer, as home does', async () => {
  const { router, view } = await openInbox()
  await openItem('Alpha')
  view.unmount()
  // A new router over the same history entry is a page reload.
  await openInbox({ history: router.history })
  expect(
    await screen.findByRole('heading', { level: 1, name: 'Alpha' }),
  ).toBeTruthy()
})

it('keeps the selection while the drawer is open and after it closes', async () => {
  const { router } = await openInbox()
  select('Beta')
  const dialog = await openItem('Alpha')
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
  await waitForNoDrawer()
  expect(router.history.location.href).toBe('/inbox')
  expect(isSelected('Beta')).toBe(true)
  expect(isSelected('Alpha')).toBe(false)
})

it('publishes from the drawer and advances through the inbox, closing after the last item', async () => {
  const { router } = await openInbox()
  select('Beta')
  select('Gamma')
  let dialog = await openItem('Beta')
  fireEvent.click(dialog.getByRole('button', { name: 'Publish item' }))
  dialog = await loadedDrawer('Gamma')
  expect(publishInbox).toHaveBeenCalledWith({ data: { ids: ['b'] } })
  expect(toast.success).toHaveBeenLastCalledWith(
    'Published 1 item to your gallery.',
  )
  expect(router.history.location.pathname).toBe('/items/c')
  // Keyboard users stay in the drawer, not on the page behind it.
  expect(document.activeElement).toBe(await drawer('Gamma'))
  await waitFor(() =>
    expect(
      dialog
        .getByRole('button', { name: 'Publish item' })
        .hasAttribute('disabled'),
    ).toBe(false),
  )
  fireEvent.click(dialog.getByRole('button', { name: 'Publish item' }))
  await waitForNoDrawer()
  await waitFor(() =>
    expect(screen.queryByRole('link', { name: 'Gamma' })).toBeNull(),
  )
  expect(router.history.location.href).toBe('/inbox')
  expect(screen.queryByRole('link', { name: 'Beta' })).toBeNull()
  expect(isSelected('Alpha')).toBe(false)
  expect(screen.getByText('Select all')).toBeTruthy()
})

it('returns to the inbox with Back after advancing', async () => {
  const { router } = await openInbox()
  const dialog = await openItem('Alpha')
  fireEvent.click(dialog.getByRole('button', { name: 'Publish item' }))
  await drawer('Beta')
  await act(() => router.history.back())
  await waitForNoDrawer()
  expect(router.history.location.href).toBe('/inbox')
})

it('discards from the drawer after confirming with the inbox copy, then advances', async () => {
  await openInbox()
  select('Alpha')
  select('Gamma')
  const dialog = await openItem('Alpha')
  fireEvent.click(dialog.getByRole('button', { name: 'Discard item' }))
  expect(discardInbox).not.toHaveBeenCalled()
  await confirmDiscard()
  await drawer('Beta')
  expect(discardInbox).toHaveBeenCalledWith({ data: { ids: ['a'] } })
  expect(toast.success).toHaveBeenLastCalledWith('Discarded 1 item.')
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  fireEvent.click(
    within(await drawer('Beta')).getByRole('button', { name: 'Close' }),
  )
  await waitForNoDrawer()
  expect(screen.queryByRole('link', { name: 'Alpha' })).toBeNull()
  expect(isSelected('Gamma')).toBe(true)
  expect(screen.getByText('1 selected')).toBeTruthy()
})

it('keeps the item and its confirmation open when a discard fails', async () => {
  vi.mocked(discardInbox).mockRejectedValueOnce(new Error('offline'))
  const { router } = await openInbox()
  const dialog = await openItem('Alpha')
  fireEvent.click(dialog.getByRole('button', { name: 'Discard item' }))
  await confirmDiscard()
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Could not discard. Please try again.',
  )
  expect(router.state.location.search).toEqual({ item: 'a' })
  await confirmDiscard()
  expect(await drawer('Beta')).toBeTruthy()
})

it('deletes through the inbox action and closes the drawer instead of advancing', async () => {
  const { router } = await openInbox()
  select('Alpha')
  select('Beta')
  const dialog = await openItem('Alpha')
  fireEvent.click(dialog.getByRole('button', { name: 'Delete item' }))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Delete permanently' }),
  )
  await waitForNoDrawer()
  expect(deleteInbox).toHaveBeenCalledWith({ data: { ids: ['a'] } })
  expect(toast.success).toHaveBeenLastCalledWith('Deleted 1 item.')
  await waitFor(() =>
    expect(screen.queryByRole('link', { name: 'Alpha' })).toBeNull(),
  )
  expect(router.history.location.href).toBe('/inbox')
  expect(isSelected('Beta')).toBe(true)
  expect(screen.getByText('1 selected')).toBeTruthy()
})

it('asks before a dirty edit is lost by closing the inbox drawer', async () => {
  await openInbox()
  const dialog = await openItem('Alpha')
  fireEvent.click(dialog.getByRole('button', { name: 'Edit item' }))
  fireEvent.change(dialog.getByLabelText('Title'), {
    target: { value: 'Unsaved' },
  })
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
  expect(
    await screen.findByRole('alertdialog', { name: 'Discard changes?' }),
  ).toBeTruthy()
})

it('closes the edit form after each save and keeps the drawer open', async () => {
  vi.mocked(saveItemEdits).mockImplementation(options => {
    const edits = editItemSchema.parse(options?.data)
    stored = stored.map(item =>
      item.id === edits.id ? { ...item, ...edits } : item,
    )
    return Promise.resolve()
  })
  await openInbox()
  let dialog = await openItem('Alpha')
  for (const title of ['First save', 'Second save']) {
    const previous = stored[0]?.title
    fireEvent.click(dialog.getByRole('button', { name: 'Edit item' }))
    const input = dialog.getByLabelText('Title')
    expect(elementOf(HTMLInputElement, input).value).toBe(previous)
    fireEvent.change(input, { target: { value: title } })
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }))
    // biome-ignore lint/performance/noAwaitInLoops: The second save starts from the first.
    dialog = within(await drawer(title))
    expect(
      await dialog.findByRole('button', { name: 'Edit item' }),
    ).toBeTruthy()
    expect(dialog.queryByLabelText('Title')).toBeNull()
  }
})

it('asks for a stale inbox again when the owner comes back to the page', async () => {
  const { router } = await openInbox()
  await act(() => router.navigate({ to: '/' }))
  growStale()
  await act(() => router.navigate({ to: '/inbox' }))
  await waitFor(() => expect(getInbox).toHaveBeenCalledTimes(2))
})

it('asks for a stale inbox again when the owner comes back to the tab, with an item open or not', async () => {
  await openInbox()
  const comeBack = () =>
    act(() => {
      focusManager.setFocused(false)
      growStale()
      focusManager.setFocused(true)
    })
  comeBack()
  await waitFor(() => expect(getInbox).toHaveBeenCalledTimes(2))
  await openItem('Alpha')
  const before = vi.mocked(getInbox).mock.calls.length
  comeBack()
  await waitFor(() =>
    expect(vi.mocked(getInbox).mock.calls.length).toBeGreaterThan(before),
  )
})

describe('from the row', () => {
  it('shows the item at once, and the owner’s tools once the full item loads', async () => {
    const request = deferred<OwnerItem | null>()
    vi.mocked(getOwnerItem).mockReturnValue(request.promise)
    await openInbox()
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = within(await drawer('Alpha'))
    expect(dialog.getByText('Alpha description')).toBeTruthy()
    expect(dialog.getByText('Alpha note')).toBeTruthy()
    // An inbox item is private from the first moment: nothing to share.
    expect(dialog.getAllByRole('button')).toEqual([
      dialog.getByRole('button', { name: 'Close' }),
    ])
    await act(() => request.resolve(saved('a', 'Alpha')))
    expect(
      await dialog.findByRole('button', { name: 'Publish item' }),
    ).toBeTruthy()
    expect(dialog.getByRole('button', { name: 'Edit item' })).toBeTruthy()
  })

  it('opens and closes without asking for the inbox again', async () => {
    await openInbox()
    growStale()
    const dialog = await openItem('Alpha')
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
    await waitForNoDrawer()
    expect(getInbox).toHaveBeenCalledOnce()
  })

  it('opens without waiting to check who is signed in', async () => {
    await openInbox()
    growStale()
    vi.mocked(getBootstrap).mockReturnValue(new Promise(() => undefined))
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    expect(await drawer('Alpha')).toBeTruthy()
    expect(getBootstrap).toHaveBeenCalledTimes(2)
  })

  it('leaves the inbox when that check finds the owner signed out', async () => {
    await openInbox()
    growStale()
    stubBootstrap({ owner: null })
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    expect(
      await screen.findByRole('heading', { name: 'Page not found' }),
    ).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('Alpha')).toBeNull()
  })

  it('says so when the item is gone since the inbox loaded', async () => {
    await openInbox()
    stored = stored.filter(item => item.id !== 'a')
    fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
    const dialog = within(await drawer('Item not found'))
    expect(dialog.getByText('This item is no longer available.')).toBeTruthy()
  })
})
