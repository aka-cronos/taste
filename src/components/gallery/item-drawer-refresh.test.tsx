import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getItemCollections,
  setCollectionMembership,
} from '@/lib/collections/server'
import { editItemSchema } from '@/lib/items/edit-input'
import { publishInbox } from '@/lib/items/inbox-server'
import {
  changeItemVisibility,
  getOwnerItem,
  saveItemEdits,
} from '@/lib/items/manage-server'
import { endSession } from '@/lib/query-client'
import { deferred, elementOf } from '@/test/dom'
import type { AppRouter } from '@/test/item-app'
import {
  drawer,
  inbox,
  items,
  navigatePanel,
  note,
  openApp,
  owner,
  resetItemApp,
  waitForNoDrawer,
} from '@/test/item-app'
import { ownerItemFor } from '@/test/owner-item'
import { stubBootstrap } from '@/test/router'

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

beforeEach(resetItemApp)
afterEach(cleanup)

const offline = () => Promise.reject(new Error('Offline'))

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

/** Each visibility change from the item's controls, and what it leads to. */
const visibilityChanges = [
  {
    action: 'Move to inbox',
    before: 'Published · visible to everyone',
    next: 'Publish item',
    result: 'Inbox · only you can see this',
  },
  {
    action: 'Publish item',
    before: 'Inbox · only you can see this',
    next: 'Move to inbox',
    result: 'Published · visible to everyone',
  },
]

/** Puts item `a` where `action` applies, and stores the change it makes. */
function storeVisibility(action: string, change = () => Promise.resolve()) {
  if (action === 'Publish item') {
    inbox.add('a')
  }
  vi.mocked(changeItemVisibility).mockImplementation(async () => {
    await change()
    inbox.add('a')
  })
  vi.mocked(publishInbox).mockImplementation(async () => {
    await change()
    inbox.delete('a')
    return 1
  })
}

describe('when the refetch after a visibility change fails', () => {
  it.each(
    visibilityChanges.flatMap(change => [
      { ...change, place: 'the drawer', url: '/?item=a' },
      { ...change, place: 'the full item page', url: '/items/a' },
    ]),
  )(
    'shows the result of "$action" in $place',
    async ({ action, before, next, result, url }) => {
      storeVisibility(action, () => {
        vi.mocked(getOwnerItem).mockImplementation(offline)
        return Promise.resolve()
      })
      const { router } = await openApp({ signedIn: true, url })
      expect(await screen.findByText(before)).toBeTruthy()
      const loads = vi.mocked(getOwnerItem).mock.calls.length
      fireEvent.click(screen.getByRole('button', { name: action }))
      await waitFor(() =>
        expect(vi.mocked(getOwnerItem).mock.calls.length).toBeGreaterThan(
          loads,
        ),
      )
      await waitFor(() =>
        expect(router.options.context.queryClient.isMutating()).toBe(0),
      )
      expect(screen.getByText(result)).toBeTruthy()
      expect(screen.queryByText(before)).toBeNull()
      expect(screen.getByRole('button', { name: next })).toBeTruthy()
      // Only a published item can be shared.
      expect(
        screen.queryAllByRole('button', { name: 'Copy link' }),
      ).toHaveLength(action === 'Publish item' ? 1 : 0)
    },
  )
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

    it.each(visibilityChanges)(
      'keeps the result of "$action"',
      async ({ action, before, result }) => {
        const older = deferred()
        const change = deferred()
        storeVisibility(action, () => change.promise)
        const { router } = await openApp({ signedIn: true, url: '/?item=a' })
        expect(await screen.findByText(before)).toBeTruthy()
        const loads = vi.mocked(getOwnerItem).mock.calls.length
        vi.mocked(getOwnerItem)
          .mockImplementation(offline)
          .mockImplementationOnce(async () => {
            await older.promise
            return ownerItemFor(note('a', 'Alpha'), {
              status: action === 'Publish item' ? 'inbox' : 'published',
            })
          })
        const refreshed = refetch(router, 'item')
        await waitFor(() =>
          expect(getOwnerItem).toHaveBeenCalledTimes(loads + 1),
        )
        fireEvent.click(screen.getByRole('button', { name: action }))
        await waitFor(() =>
          expect(router.options.context.queryClient.isMutating()).toBe(1),
        )
        await answerBoth(older, change, router)
        await refreshed
        expect(vi.mocked(getOwnerItem).mock.calls.length).toBeGreaterThan(
          loads + 1,
        )
        expect(screen.getByText(result)).toBeTruthy()
        expect(screen.queryByText(before)).toBeNull()
      },
    )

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
    await act(() => refresh.resolve())
    await waitFor(() => expect(queryClient.isMutating()).toBe(0))
    expect(router.state.location.search).toEqual({})
    expect(await screen.findByRole('link', { name: 'Updated' })).toBeTruthy()
  })

  it.each(visibilityChanges)(
    'closes after "$action" once its result shows',
    async ({ action, next }) => {
      storeVisibility(action)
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
    },
  )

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
    expect(queryClient.isMutating()).toBe(1)

    fireEvent.click(screen.getByRole('link', { name: 'Gallery' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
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

  it.each(visibilityChanges)(
    'does not store the result of "$action" again',
    async ({ action }) => {
      const change = deferred()
      storeVisibility(action, () => change.promise)
      const { router } = await openApp({ signedIn: true, url: '/?item=a' })
      const { queryClient } = router.options.context
      fireEvent.click(await screen.findByRole('button', { name: action }))
      await waitFor(() => expect(queryClient.isMutating()).toBe(1))
      stubBootstrap({ owner: null })
      await act(() => endSession(queryClient, router))
      await act(() => change.resolve())
      await waitFor(() => expect(queryClient.isMutating()).toBe(0))
      expect(
        queryClient.getQueryData(['owner', owner.email, 'item', 'a']),
      ).toBeUndefined()
    },
  )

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
