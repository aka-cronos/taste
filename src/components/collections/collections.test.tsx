import type { RouterHistory } from '@tanstack/react-router'
import { createBrowserHistory, HeadContent } from '@tanstack/react-router'
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { authClient } from '@/lib/auth/client'
import type { MembershipChange } from '@/lib/collections/model'
import {
  createCollection,
  deleteCollection,
  getCollection,
  getCollections,
  getItemCollections,
  listCollectionItems,
  setCollectionMembership,
  updateCollection,
} from '@/lib/collections/server'
import { ownerCollections } from '@/lib/collections/store'
import { getOwnerItem } from '@/lib/items/manage-server'
import type { OwnerItem } from '@/lib/items/model'
import { Route as RootRoute } from '@/routes/__root'
import { Route as CollectionRoute } from '@/routes/collections/$id'
import { Route as CollectionsRoute } from '@/routes/collections/index'
import { Route as ItemRoute } from '@/routes/items/$id'
import { expectNamedWhileOpen } from '@/test/combobox'
import { deferred, elementOf } from '@/test/dom'
import { addItem, createTestStore } from '@/test/items'
import { componentOf, renderAppRoute, stubBootstrap } from '@/test/router'
import { storage } from '@/test/server-env'

// Server functions can't load in jsdom: these run the real stores, over an
// in-memory database. `server.test.ts` covers their owner checks.
vi.mock('@/lib/collections/server', async () => {
  const { ownerCollections: collections } = await import(
    '@/lib/collections/store'
  )
  const store = () => collections(storage.db)
  type Fields = Parameters<ReturnType<typeof store>['create']>[0]
  interface Id {
    id: string
  }
  return {
    createCollection: vi.fn(({ data }: { data: Fields }) =>
      store().create(data),
    ),
    deleteCollection: vi.fn(({ data }: { data: Id }) =>
      store().remove(data.id),
    ),
    getCollection: vi.fn(({ data }: { data: Id }) => store().get(data.id)),
    getCollections: vi.fn(() => store().list()),
    getItemCollections: vi.fn(({ data }: { data: Id }) =>
      store().forItem(data.id),
    ),
    listCollectionItems: vi.fn(({ data: { id, ...input } }: { data: Id }) =>
      store().items(id, input),
    ),
    setCollectionMembership: vi.fn(({ data }: { data: MembershipChange }) =>
      store().setMembership(data),
    ),
    updateCollection: vi.fn(({ data }: { data: Fields & Id }) =>
      store().update(data.id, data),
    ),
  }
})
vi.mock('@/lib/items/manage-server', async () => {
  const { ownerItems } = await import('@/lib/items/store')
  const store = () => ownerItems({ bucket: storage.bucket, db: storage.db })
  return {
    changeItemVisibility: vi.fn(),
    getOwnerItem: vi.fn(({ data }: { data: { id: string } }) =>
      store().get(data.id),
    ),
    getOwnerTags: () => Promise.resolve([]),
    permanentlyDeleteItem: vi.fn(),
    saveItemEdits: vi.fn(),
  }
})
vi.mock('@/lib/items/server', async () => {
  const { publicItems } = await import('@/lib/items/store')
  return {
    getGalleryItem: ({ data }: { data: { id: string } }) =>
      publicItems(storage.db).get(data.id),
  }
})
vi.mock('@/lib/items/inbox-server', () => ({
  deleteInbox: vi.fn(),
  discardInbox: vi.fn(),
  publishInbox: vi.fn(),
}))
vi.mock('@/lib/auth/client', () => ({
  authClient: { signIn: { social: vi.fn() }, signOut: vi.fn() },
}))
vi.mock('@/lib/request-origin', () => ({
  getRequestOrigin: () => 'https://taste.example',
}))

const owner = { email: 'owner@example.com', image: null, name: 'Owner' }
const COLLECTION_PATH = /^\/collections\/.+/u
const TITLES = /^(?:Alpha|Beta|Gamma)$/u
let test: ReturnType<typeof createTestStore>
let alpha: OwnerItem
let beta: OwnerItem

function signIn(signedIn: boolean) {
  stubBootstrap({ inboxCount: 1, owner: signedIn ? owner : null })
}

beforeEach(async () => {
  vi.clearAllMocks()
  test = createTestStore()
  storage.db = test.db
  storage.bucket = test.bucket
  signIn(true)
  alpha = await addItem(test.store, { tags: ['warm'], title: 'Alpha' })
  beta = await addItem(test.store, {
    status: 'inbox',
    title: 'Beta',
    type: 'image',
  })
})
let browserHistory: RouterHistory | undefined
afterEach(() => {
  cleanup()
  browserHistory?.destroy()
  browserHistory = undefined
  vi.useRealTimers()
})

/** Opens a page on the window's own history, which also guards reloads. */
function openInBrowser(url: string) {
  window.history.replaceState(null, '', url)
  browserHistory = createBrowserHistory()
  return open(url, browserHistory)
}

// The document shell can't nest inside the test's container, so the root's head
// tags render next to the page; React moves the title to the document.
const Layout = componentOf(RootRoute)
const root = {
  beforeLoad: RootRoute.options.beforeLoad,
  component: () => (
    <>
      <HeadContent />
      <Layout />
    </>
  ),
  head: RootRoute.options.head,
  validateSearch: RootRoute.options.validateSearch,
}

async function open(url: string, history?: RouterHistory) {
  const { router } = await renderAppRoute({
    history,
    root,
    routes: {
      '/': {},
      '/collections': CollectionsRoute.options,
      '/collections/$id': CollectionRoute.options,
      '/inbox': {},
      '/items/$id': ItemRoute.options,
    },
    url,
  })
  return router
}

async function seed(name: string, items: OwnerItem[] = [], description = '') {
  const store = ownerCollections(test.db)
  const { id } = await store.create({ description, name })
  let at = 1000
  for (const item of items) {
    const now = vi.spyOn(Date, 'now').mockReturnValue(at)
    // biome-ignore lint/performance/noAwaitInLoops: items are added in order
    await store.setMembership({
      collectionId: id,
      itemId: item.id,
      member: true,
    })
    now.mockRestore()
    at += 1000
  }
  return id
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))
/** Finds an option by name in a searchable field. */
async function choose(name: string, label = 'Collections') {
  const input = await screen.findByLabelText<HTMLInputElement>(label)
  await waitFor(() => expect(input.disabled || input.readOnly).toBe(false))
  act(() => input.focus())
  fireEvent.change(input, { target: { value: name } })
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name }))
}
const chooseTag = (tag: string) => choose(tag, 'Tags (match all selected)')
const cards = () =>
  screen.getAllByRole('link', { name: TITLES }).map(link => link.ariaLabel)

it('shows visitors a plain not-found page without asking for collections', async () => {
  const id = await seed('Secret', [alpha])
  signIn(false)
  for (const url of ['/collections', `/collections/${id}`, '/collections/x']) {
    // biome-ignore lint/performance/noAwaitInLoops: one page at a time
    await open(url)
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeTruthy()
    expect(screen.queryByText('Secret')).toBeNull()
    expect(screen.queryByRole('link', { name: 'Collections' })).toBeNull()
    cleanup()
  }
  await open(`/items/${alpha.id}`)
  expect(await screen.findByRole('heading', { name: 'Alpha' })).toBeTruthy()
  expect(screen.queryByText('Secret')).toBeNull()
  expect(screen.queryByText('Collections')).toBeNull()
  for (const call of [
    getCollections,
    getCollection,
    listCollectionItems,
    getItemCollections,
  ]) {
    expect(call).not.toHaveBeenCalled()
  }
})

/** Signs out from Settings, as the server would see it from then on. */
async function signOut() {
  vi.mocked(authClient.signOut).mockImplementationOnce(() => {
    signIn(false)
    return Promise.resolve({ data: { success: true }, error: null })
  })
  fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
  await screen.findByRole('button', { name: 'Sign in' })
}

it('drops a private collection name from the tab title on sign-out', async () => {
  const id = await seed('Secret', [alpha])
  await open(`/collections/${id}`)
  expect(document.title).toBe('Secret · Taste')
  await signOut()
  expect(
    await screen.findByRole('heading', { name: 'Page not found' }),
  ).toBeTruthy()
  await waitFor(() => expect(document.title).toBe('Taste'))
})

it('drops an inbox item from the tab title on sign-out, and keeps a published one', async () => {
  await open(`/items/${beta.id}`)
  expect(document.title).toBe('Beta · Taste')
  await signOut()
  expect(
    await screen.findByRole('heading', { name: 'Item not found' }),
  ).toBeTruthy()
  await waitFor(() => expect(document.title).toBe('Taste'))
  cleanup()
  signIn(true)
  const router = await open(`/items/${alpha.id}`)
  await signOut()
  await waitFor(() => expect(router.state.status).toBe('idle'))
  expect(screen.getByRole('heading', { name: 'Alpha' })).toBeTruthy()
  expect(document.title).toBe('Alpha · Taste')
})

it('creates a collection, requires a name, and opens its page', async () => {
  const router = await open('/collections')
  expect(screen.getByText('No collections yet')).toBeTruthy()
  press('New collection')
  await screen.findByLabelText('Name')
  type('Description (optional)', 'Swiss style')
  press('Create collection')
  expect(await screen.findByText('Enter a name.')).toBeTruthy()
  expect(createCollection).not.toHaveBeenCalled()
  type('Name', 'Posters')
  press('Create collection')
  expect(await screen.findByRole('heading', { name: 'Posters' })).toBeTruthy()
  expect(router.state.location.pathname).toMatch(COLLECTION_PATH)
  expect(screen.getByText('Swiss style')).toBeTruthy()
})

it('asks before losing a half-written collection', async () => {
  await open('/collections')
  press('New collection')
  await screen.findByLabelText('Name')
  type('Name', 'Half')
  press('Close')
  expect(await screen.findByText('Discard changes?')).toBeTruthy()
  press('Keep editing')
  expect(elementOf(HTMLInputElement, screen.getByLabelText('Name')).value).toBe(
    'Half',
  )
})

it('keeps the drawer and what was typed when saving fails', async () => {
  vi.mocked(createCollection).mockRejectedValueOnce(new Error('offline'))
  await open('/collections')
  press('New collection')
  await screen.findByLabelText('Name')
  type('Name', 'Posters')
  press('Create collection')
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Could not save the collection.',
  )
  expect(elementOf(HTMLInputElement, screen.getByLabelText('Name')).value).toBe(
    'Posters',
  )
})

/** Whether reloading or closing the tab would ask the browser to confirm. */
const reloadAsks = () => {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

/** Starts a navigation; a blocked one never settles, so it isn't awaited. */
const leave = (router: Awaited<ReturnType<typeof open>>) =>
  act(() => {
    router.navigate({ to: '/inbox' })
  })

it('holds navigation and reload while a new collection is saving', async () => {
  const saving = deferred<Awaited<ReturnType<typeof createCollection>>>()
  vi.mocked(createCollection).mockReturnValueOnce(saving.promise)
  const router = await openInBrowser('/collections')
  press('New collection')
  await screen.findByLabelText('Name')
  type('Name', 'Posters')
  press('Create collection')
  await waitFor(() => expect(createCollection).toHaveBeenCalledOnce())
  await leave(router)
  expect(router.state.location.pathname).toBe('/collections')
  expect(screen.queryByText('Discard changes?')).toBeNull()
  expect(reloadAsks()).toBe(true)
  await act(async () => saving.reject(new Error('offline')))
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Could not save the collection.',
  )
  expect(elementOf(HTMLInputElement, screen.getByLabelText('Name')).value).toBe(
    'Posters',
  )
})

it('holds navigation while an edit is saving, even one that changes nothing', async () => {
  const id = await seed('Posters')
  const saving = deferred()
  vi.mocked(updateCollection).mockReturnValueOnce(saving.promise)
  const router = await openInBrowser(`/collections/${id}`)
  press('Edit collection')
  await screen.findByLabelText('Name')
  press('Save changes')
  await waitFor(() => expect(updateCollection).toHaveBeenCalledOnce())
  await leave(router)
  expect(router.state.location.pathname).toBe(`/collections/${id}`)
  expect(reloadAsks()).toBe(true)
  await act(async () => saving.resolve())
  await waitFor(() => expect(screen.queryByLabelText('Name')).toBeNull())
  expect(reloadAsks()).toBe(false)
  await leave(router)
  expect(router.state.location.pathname).toBe('/inbox')
})

it('does not discard a draft whose save started behind the dialog', async () => {
  const saving = deferred<Awaited<ReturnType<typeof createCollection>>>()
  vi.mocked(createCollection).mockReturnValueOnce(saving.promise)
  await open('/collections')
  press('New collection')
  const name = await screen.findByLabelText('Name')
  type('Name', 'Posters')
  press('Close')
  const discard = await screen.findByRole('button', { name: 'Discard' })
  fireEvent.submit(elementOf(HTMLFormElement, name.closest('form')))
  await waitFor(() => expect(createCollection).toHaveBeenCalledOnce())
  fireEvent.click(discard)
  await act(async () => saving.reject(new Error('offline')))
  expect(elementOf(HTMLInputElement, screen.getByLabelText('Name')).value).toBe(
    'Posters',
  )
})

it('lists each collection with its cover, or a fallback without images', async () => {
  await seed('Pictures', [alpha, beta])
  await seed('Words', [alpha])
  await open('/collections')
  const [pictures, words] = within(
    screen.getByRole('list', { name: 'Collections' }),
  ).getAllByRole('listitem')
  expect(pictures?.querySelector('img')?.getAttribute('src')).toBe(
    beta.image?.url,
  )
  expect(pictures?.textContent).toContain('2 items')
  expect(words?.querySelector('img')).toBeNull()
  expect(words?.querySelector('[data-cover-fallback]')).toBeTruthy()
})

it.each([
  [0, '0 items'],
  [1, '1 item'],
  [2, '2 items'],
])(
  'counts the items of a collection on its card and its page (%i)',
  async (size, copy) => {
    const id = await seed('Pictures', [alpha, beta].slice(0, size))
    await open('/collections')
    expect(
      within(screen.getByRole('list', { name: 'Collections' })).getByText(copy),
    ).toBeTruthy()
    cleanup()
    await open(`/collections/${id}`)
    expect(
      screen.getByText(`${copy} · Private, only you can see this`),
    ).toBeTruthy()
  },
)

it('renames a collection', async () => {
  const id = await seed('Posters', [alpha], 'Old')
  await open(`/collections/${id}`)
  press('Edit collection')
  expect(
    elementOf(HTMLInputElement, await screen.findByLabelText('Name')).value,
  ).toBe('Posters')
  type('Name', 'Prints')
  type('Description (optional)', '')
  press('Save changes')
  expect(await screen.findByRole('heading', { name: 'Prints' })).toBeTruthy()
  expect(updateCollection).toHaveBeenCalledOnce()
  expect(screen.queryByText('Old')).toBeNull()
  await waitFor(() => expect(screen.queryByLabelText('Name')).toBeNull())
})

it('deletes a collection after a confirmation, keeping its items', async () => {
  const id = await seed('Posters', [alpha])
  const router = await open(`/collections/${id}`)
  press('Delete collection')
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog.textContent).toContain('Its items stay')
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Delete collection' }),
  )
  expect(await screen.findByText('No collections yet')).toBeTruthy()
  expect(deleteCollection).toHaveBeenCalledOnce()
  expect(router.state.location.pathname).toBe('/collections')
  expect(await test.store.get(alpha.id)).toEqual(alpha)
})

it('filters and sorts a collection from the URL, and keeps both together', async () => {
  const gamma = await addItem(test.store, { tags: ['warm'], title: 'Gamma' })
  const id = await seed('Mixed', [beta, alpha, gamma])
  const router = await open(`/collections/${id}`)
  expect(cards()).toEqual(['Gamma', 'Alpha', 'Beta'])
  type('Sort by', 'title-asc')
  await waitFor(() => expect(cards()).toEqual(['Alpha', 'Beta', 'Gamma']))
  await chooseTag('warm')
  await waitFor(() => expect(cards()).toEqual(['Alpha', 'Gamma']))
  expect(router.state.location.search).toEqual({
    sort: 'title-asc',
    tags: ['warm'],
  })
  type('Sort by', 'newest')
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ tags: ['warm'] }),
  )
  cleanup()
  await open(`/collections/${id}?type=image&sort=nonsense`)
  expect(cards()).toEqual(['Beta'])
  expect(screen.getByDisplayValue('Newest added')).toBeTruthy()
})

it('builds each filter change on the ones still loading', async () => {
  const id = await seed('Mixed', [beta, alpha])
  const router = await open(`/collections/${id}`)
  const loading = deferred()
  const list = vi.mocked(listCollectionItems)
  const listNow = list.getMockImplementation()
  list.mockImplementationOnce(async input => {
    await loading.promise
    return listNow?.(input) ?? { items: [], nextCursor: null }
  })
  type('Type', 'link')
  expect(screen.getByDisplayValue('Link')).toBeTruthy()
  expect(router.state.resolvedLocation?.search).toEqual({})
  type('Search', 'Beta')
  screen.getByRole<HTMLInputElement>('searchbox').form?.requestSubmit()
  type('Sort by', 'title-asc')
  await chooseTag('warm')
  expect(router.state.resolvedLocation?.search).toEqual({})
  await act(async () => loading.resolve())
  expect(await screen.findByText('No items match these filters.')).toBeTruthy()
  expect(router.state.location.search).toEqual({
    q: 'Beta',
    sort: 'title-asc',
    tags: ['warm'],
    type: 'link',
  })
  expect(screen.queryByRole('link', { name: 'Beta' })).toBeNull()
})

it('marks inbox items and offers no Share for them', async () => {
  const id = await seed('Mixed', [alpha, beta])
  await open(`/collections/${id}`)
  const card = (name: string) =>
    within(
      elementOf(
        HTMLElement,
        screen.getByRole('link', { name }).closest('article'),
      ),
    )
  expect(card('Beta').getByText('Inbox')).toBeTruthy()
  expect(card('Beta').queryByRole('button')).toBeNull()
  expect(card('Alpha').queryByText('Inbox')).toBeNull()
  expect(card('Alpha').getByRole('button')).toBeTruthy()
})

it('opens an item from its card, without asking for the collection again', async () => {
  const id = await seed('Posters', [alpha, beta])
  await open(`/collections/${id}`)
  vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ['Date'] })
  const request = deferred<OwnerItem | null>()
  vi.mocked(getOwnerItem).mockReturnValueOnce(request.promise)
  fireEvent.click(screen.getByRole('link', { name: 'Beta' }))
  const dialog = await screen.findByRole('dialog', { name: 'Beta' })
  // An inbox item is private from the first moment.
  expect(within(dialog).queryByRole('button')?.ariaLabel).toBe('Close')
  await act(() => request.resolve(beta))
  expect(
    await within(dialog).findByRole('button', { name: 'Edit item' }),
  ).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(listCollectionItems).toHaveBeenCalledOnce()
  expect(getCollection).toHaveBeenCalledOnce()
})

it('says so when a collection does not exist', async () => {
  await open('/collections/missing')
  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeTruthy()
})

it('adds an inbox item to two collections and removes it from one', async () => {
  const [one, two] = [await seed('One'), await seed('Two')]
  await open(`/items/${beta.id}`)
  const members = async () =>
    (await ownerCollections(test.db).forItem(beta.id))
      .filter(({ member }) => member)
      .map(({ id }) => id)
  const pick = async (name: string) => {
    await choose(name)
    await screen.findByLabelText(`Remove from ${name}`)
  }
  await pick('One')
  await waitFor(async () => expect(await members()).toEqual([one]))
  await pick('Two')
  await waitFor(async () => expect(await members()).toEqual([one, two]))
  await waitFor(() =>
    expect(
      elementOf(HTMLInputElement, screen.getByLabelText('Collections'))
        .readOnly,
    ).toBe(false),
  )
  fireEvent.click(
    screen.getByRole('button', { hidden: true, name: 'Remove from One' }),
  )
  await waitFor(async () => expect(await members()).toEqual([two]))
  expect(await test.store.get(beta.id)).toEqual(beta)
})

it('keeps the Collections field and its list named while the list is open', async () => {
  await seed('One')
  await open(`/items/${alpha.id}`)
  await expectNamedWhileOpen('Collections')
})

it('puts the stored collections back when a change fails', async () => {
  await seed('One')
  vi.mocked(setCollectionMembership).mockRejectedValueOnce(new Error('offline'))
  await open(`/items/${alpha.id}`)
  await choose('One')
  expect(
    await screen.findByText(
      'Could not update the collections. Please try again.',
    ),
  ).toBeTruthy()
  expect(screen.queryByLabelText('Remove from One')).toBeNull()
})
