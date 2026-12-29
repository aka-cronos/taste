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
import {
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { LazyAddItemDrawer } from '@/components/gallery/add-item'
import type { Owner } from '@/lib/auth/owner'
import {
  getOwnerItem,
  getOwnerTags,
  saveItemEdits,
} from '@/lib/items/manage-server'
import type { GalleryItem } from '@/lib/items/model'
import {
  getGalleryItem,
  listGallery,
  listGalleryTags,
} from '@/lib/items/server'
import { Route as RootRoute } from '@/routes/__root'
import { Route as GalleryRoute } from '@/routes/index'
import { Route as ItemRoute } from '@/routes/items/$id'
import { deferred, elementOf } from '@/test/dom'
import { ownerItemFor } from '@/test/owner-item'
import { renderAppRoute, stubBootstrap } from '@/test/router'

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

const LINK = 'https://example.com/pasted'
const owner: Owner = { email: 'owner@example.com', image: null, name: 'Owner' }
const alpha: GalleryItem = {
  credit: null,
  description: 'Alpha description',
  id: 'a',
  image: null,
  media: [],
  note: 'Alpha note',
  publishedAt: 1,
  sourceUrl: null,
  tags: [],
  title: 'Alpha',
  type: 'note',
}

beforeAll(LazyAddItemDrawer.preload)
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(listGallery).mockResolvedValue({ items: [alpha], nextCursor: null })
  vi.mocked(listGalleryTags).mockResolvedValue([])
  vi.mocked(getGalleryItem).mockResolvedValue(alpha)
  vi.mocked(getOwnerTags).mockResolvedValue([])
  vi.mocked(getOwnerItem).mockResolvedValue(
    ownerItemFor(alpha, { status: 'published' }),
  )
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: () => 'blob:preview',
      revokeObjectURL: () => undefined,
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function openGallery(history?: RouterHistory) {
  stubBootstrap({ owner })
  const { router } = await renderAppRoute({
    history,
    root: {
      beforeLoad: RootRoute.options.beforeLoad,
      component: RootRoute.options.component,
    },
    routes: { '/': GalleryRoute.options, '/items/$id': ItemRoute.options },
  })
  return router
}

/** Opens Alpha and changes its title without saving. */
async function editAlpha() {
  fireEvent.click(screen.getByRole('link', { name: 'Alpha' }))
  const dialog = await screen.findByRole('dialog', { name: 'Alpha' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Edit item' }))
  fireEvent.change(within(dialog).getByLabelText('Title'), {
    target: { value: 'Unsaved' },
  })
  return dialog
}

/** Pastes outside a text field, and lets the navigation it asks for start. */
async function paste(content: string | File) {
  await act(() => {
    fireEvent.paste(document.body, {
      clipboardData:
        typeof content === 'string'
          ? { files: [], getData: () => content }
          : { files: [content], getData: () => '' },
    })
  })
}

async function answer(choice: 'Discard' | 'Keep editing') {
  const confirm = await screen.findByRole('alertdialog', {
    name: 'Discard changes?',
  })
  fireEvent.click(within(confirm).getByRole('button', { name: choice }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
}

function addForm() {
  return screen.findByRole('dialog', { name: 'Add item' })
}

async function pressAddItem() {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: 'Add item' }))
  return await addForm()
}

function fieldValue(form: HTMLElement, label: 'Note' | 'URL') {
  const field = within(form).getByLabelText(label)
  return field instanceof HTMLTextAreaElement
    ? field.value
    : elementOf(HTMLInputElement, field).value
}

function expectEmpty(form: HTMLElement) {
  // The URL field also proves the form is back on its default type.
  expect(fieldValue(form, 'URL')).toBe('')
  expect(fieldValue(form, 'Note')).toBe('')
}

it.each([
  ['link', LINK],
  ['note', 'A pasted thought'],
  ['image', new File(['png'], 'pasted.png', { type: 'image/png' })],
])('forgets a pasted %s when the owner keeps editing', async (_, content) => {
  const router = await openGallery()
  const dialog = await editAlpha()
  await paste(content)
  await answer('Keep editing')
  expect(router.state.location.search).toEqual({ item: 'a' })
  expect(screen.queryByRole('dialog', { name: 'Add item' })).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
  await answer('Discard')
  expectEmpty(await pressAddItem())
})

it('forgets what was pasted while a save kept the item open', async () => {
  const request = deferred<null>()
  vi.mocked(saveItemEdits).mockImplementation(() => request.promise)
  const router = await openGallery()
  const dialog = await editAlpha()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(saveItemEdits).toHaveBeenCalledOnce())
  await paste(LINK)
  expect(screen.queryByRole('alertdialog')).toBeNull()
  await act(() => request.resolve(null))
  await within(dialog).findByRole('button', { name: 'Edit item' })
  await act(() => router.history.back())
  expectEmpty(await pressAddItem())
})

it('forgets what was pasted when the owner goes Back instead of answering', async () => {
  const router = await openGallery()
  await editAlpha()
  await paste(LINK)
  await screen.findByRole('alertdialog', { name: 'Discard changes?' })
  await act(() => router.history.back())
  expectEmpty(await pressAddItem())
})

it('forgets what was pasted when the owner discards to go Back in the browser', async () => {
  window.history.replaceState(null, '', '/')
  const history = createBrowserHistory()
  onTestFinished(() => history.destroy())
  const router = await openGallery(history)
  await editAlpha()
  await paste(LINK)
  await screen.findByRole('alertdialog', { name: 'Discard changes?' })
  // The browser moves first; the router then puts it back and asks again.
  const moved = new Promise(resolve => {
    window.addEventListener('popstate', resolve, { once: true })
  })
  await act(async () => {
    history.back()
    await moved
  })
  await answer('Discard')
  await waitFor(() => expect(router.state.location.search).toEqual({}))
  expectEmpty(await pressAddItem())
})

it('keeps a refused paste out of an add form reached through history', async () => {
  const router = await openGallery()
  const form = await pressAddItem()
  fireEvent.click(within(form).getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await editAlpha()
  await paste(LINK)
  await answer('Keep editing')
  // Past the item and the gallery, to the entry that has the form open.
  await act(() => router.history.go(-2))
  expect(router.state.location.search).toEqual({ add: true })
  expectEmpty(await addForm())
})

it('opens the form with what was pasted once the owner discards', async () => {
  const router = await openGallery()
  await editAlpha()
  await paste(LINK)
  await answer('Discard')
  expect(fieldValue(await addForm(), 'URL')).toBe(LINK)
  expect(router.state.location.search).toEqual({ add: true })
})

it('opens the form with the paste the owner let through, not a refused one', async () => {
  await openGallery()
  await editAlpha()
  await paste(LINK)
  await answer('Keep editing')
  await paste('A pasted thought')
  await answer('Discard')
  expect(fieldValue(await addForm(), 'Note')).toBe('A pasted thought')
})

it('fills the form in when nothing holds the navigation, open or not', async () => {
  await openGallery()
  await paste(LINK)
  const form = await addForm()
  expect(fieldValue(form, 'URL')).toBe(LINK)
  await paste(`${LINK}/again`)
  expect(fieldValue(form, 'URL')).toBe(`${LINK}/again`)
})
