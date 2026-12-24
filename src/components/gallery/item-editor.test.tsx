import type { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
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
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ItemEditor } from '@/components/gallery/item-editor'
import type { Owner } from '@/lib/auth/owner'
import { getItemCollections } from '@/lib/collections/server'
import type { ItemEditorData } from '@/lib/items/edit-input'
import { editItemSchema, visibilitySchema } from '@/lib/items/edit-input'
import {
  deleteInbox,
  discardInbox,
  publishInbox,
} from '@/lib/items/inbox-server'
import {
  changeItemVisibility,
  getOwnerItem,
  getOwnerTags,
  permanentlyDeleteItem,
  saveItemEdits,
} from '@/lib/items/manage-server'
import type { GalleryItem } from '@/lib/items/model'
import { getGalleryItem } from '@/lib/items/server'
import { createQueryClient } from '@/lib/query-client'
import { Route as RootRoute } from '@/routes/__root'
import { Route } from '@/routes/items/$id'
import { elementOf } from '@/test/dom'
import { hydrateWithRouter, renderRouter, stubBootstrap } from '@/test/router'

vi.mock('@/lib/collections/server', async () =>
  (await import('@/test/collections-server')).createCollectionsServerFake(),
)
vi.mock('@/lib/items/manage-server', () => ({
  changeItemVisibility: vi.fn(),
  getOwnerItem: vi.fn(),
  getOwnerTags: vi.fn(),
  permanentlyDeleteItem: vi.fn(),
  saveItemEdits: vi.fn(),
}))
vi.mock('@/lib/items/inbox-server', () => ({
  deleteInbox: vi.fn(),
  discardInbox: vi.fn(),
  publishInbox: vi.fn(),
}))
vi.mock('@/lib/items/server', () => ({ getGalleryItem: vi.fn() }))
vi.mock('@/lib/request-origin', () => ({
  getRequestOrigin: () => 'https://taste.example',
}))
const owner: Owner = { email: 'owner@example.com', image: null, name: 'Owner' }
let editor: ItemEditorData
/** The store keeps empty optional text as null. */
const orNull = (value: string) => (value === '' ? null : value)
let item: GalleryItem
beforeEach(() => {
  vi.resetAllMocks()
  editor = {
    creditAuthor: '',
    creditUrl: '',
    description: 'A reference',
    id: 'item',
    note: 'A note',
    status: 'published',
    tags: ['warm'],
    title: 'Original',
  }
  item = {
    credit: null,
    description: editor.description,
    id: 'item',
    image: null,
    media: [],
    note: editor.note,
    publishedAt: 1,
    sourceUrl: null,
    tags: editor.tags,
    title: editor.title,
    type: 'note',
  }
  // The owner's item, as the store returns it after the edits so far.
  vi.mocked(getOwnerItem).mockImplementation(() =>
    Promise.resolve({
      ...item,
      creditAuthor: orNull(editor.creditAuthor),
      creditUrl: orNull(editor.creditUrl),
      description: editor.description,
      note: orNull(editor.note),
      origin: 'manual',
      status: editor.status,
      tags: editor.tags,
      title: orNull(editor.title),
    }),
  )
  vi.mocked(getOwnerTags).mockResolvedValue(['warm', 'poster'])
  vi.mocked(getGalleryItem).mockResolvedValue(item)
})
afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})
/** Stores each save, so the refetched item carries it. */
function storeSaves() {
  vi.mocked(saveItemEdits).mockImplementation(options => {
    editor = { ...editor, ...editItemSchema.parse(options?.data) }
    item = { ...item, title: editor.title }
    return Promise.resolve()
  })
}
window.scrollTo = () => undefined
async function open(signedIn = true, url = '/items/item') {
  stubBootstrap({ owner: signedIn ? owner : null })
  const queryClient = createQueryClient()
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    beforeLoad: RootRoute.options.beforeLoad,
  })
  const routeTree = root.addChildren([
    createRoute({
      component: () => <p>Gallery home</p>,
      getParentRoute: () => root,
      path: '/',
    }),
    createRoute({
      ...Route.options,
      getParentRoute: () => root,
      path: '/items/$id',
    }),
  ])
  const router = createRouter({
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: [url] }),
    routeTree,
  })
  setupRouterSsrQueryIntegration({ queryClient, router })
  await renderRouter(router)
  return router
}
it('shows no edit, visibility or delete controls to visitors', async () => {
  await open(false)
  expect(screen.getByRole('heading', { name: 'Original' })).toBeTruthy()
  expect(screen.queryByRole('region', { name: 'Manage item' })).toBeNull()
  expect(getOwnerItem).not.toHaveBeenCalled()
})
it('saves inline edits and refreshes the displayed item', async () => {
  storeSaves()
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Updated' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('heading', { name: 'Updated' })).toBeTruthy()
  expect(saveItemEdits).toHaveBeenCalledWith({
    data: expect.objectContaining({ id: 'item', title: 'Updated' }),
  })
})
it('opens straight into the edit form from ?edit=true and drops it after saving', async () => {
  storeSaves()
  const router = await open(true, '/items/item?edit=true')
  expect(screen.getByRole('button', { name: 'Cancel editing' })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'From the inbox' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(
    await screen.findByRole('heading', { name: 'From the inbox' }),
  ).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Edit item' })).toBeTruthy()
  expect(router.state.location.search).toEqual({})
})
it('does not submit the server-rendered edit form before hydration', async () => {
  const nativeSubmit = vi.fn((event: Event) => event.preventDefault())
  const { errors } = await hydrateWithRouter(
    <ItemEditor initial={editor} onActed={vi.fn()} startEditing tags={[]} />,
    html => {
      html.addEventListener('submit', nativeSubmit)
      const save = screen.getByRole('button', { name: 'Save changes' })
      expect(save.matches(':disabled')).toBe(true)
      save.click()
      expect(nativeSubmit).not.toHaveBeenCalled()
      html.removeEventListener('submit', nativeSubmit)
    },
  )
  expect(errors).toEqual([])
  const save = screen.getByRole('button', { name: 'Save changes' })
  expect(save.matches(':disabled')).toBe(false)
  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Updated' },
  })
  fireEvent.click(save)
  await waitFor(() =>
    expect(saveItemEdits).toHaveBeenCalledExactlyOnceWith({
      data: expect.objectContaining({ title: 'Updated' }),
    }),
  )
})

it('hides and republishes from the same detail page', async () => {
  vi.mocked(changeItemVisibility).mockImplementation(options => {
    const { status } = visibilitySchema.parse(options?.data)
    editor = { ...editor, status }
    return Promise.resolve()
  })
  vi.mocked(publishInbox).mockImplementation(() => {
    editor = { ...editor, status: 'published' }
    return Promise.resolve(1)
  })
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Move to inbox' }))
  expect(
    await screen.findByRole('button', { name: 'Publish item' }),
  ).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Publish item' }))
  expect(
    await screen.findByRole('button', { name: 'Move to inbox' }),
  ).toBeTruthy()
})
it('asks before leaving the full page with unsaved changes', async () => {
  const router = await open()
  fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Unsaved' },
  })
  fireEvent.click(screen.getByRole('link', { name: 'Gallery' }))
  let confirm = await screen.findByRole('alertdialog', {
    name: 'Discard changes?',
  })
  expect(router.state.location.pathname).toBe('/items/item')
  fireEvent.click(within(confirm).getByRole('button', { name: 'Keep editing' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(
    elementOf(HTMLInputElement, screen.getByLabelText('Title')).value,
  ).toBe('Unsaved')
  fireEvent.click(screen.getByRole('link', { name: 'Gallery' }))
  confirm = await screen.findByRole('alertdialog', { name: 'Discard changes?' })
  fireEvent.click(within(confirm).getByRole('button', { name: 'Discard' }))
  expect(await screen.findByText('Gallery home')).toBeTruthy()
})
it('deletes from the full page without asking about unsaved changes', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Unsaved' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Delete item' }))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Delete permanently' }),
  )
  expect(await screen.findByText('Gallery home')).toBeTruthy()
})
it('offers Discard on inbox items only and leaves the page after it', async () => {
  vi.mocked(discardInbox).mockResolvedValue(1)
  editor = { ...editor, status: 'inbox' }
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Discard item' }))
  const confirm = await screen.findByRole('alertdialog', {
    name: 'Discard 1 item?',
  })
  fireEvent.click(within(confirm).getByRole('button', { name: 'Discard' }))
  expect(await screen.findByText('Gallery home')).toBeTruthy()
  expect(discardInbox).toHaveBeenCalledWith({ data: { ids: ['item'] } })
})
it('does not offer Discard on published items', async () => {
  await open()
  expect(screen.getByRole('button', { name: 'Delete item' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Discard item' })).toBeNull()
})
it('requires confirmation and navigates away only after deleting', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Delete item' }))
  expect(await screen.findByRole('alertdialog')).toBeTruthy()
  expect(permanentlyDeleteItem).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(permanentlyDeleteItem).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Delete item' }))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Delete permanently' }),
  )
  expect(await screen.findByText('Gallery home')).toBeTruthy()
  expect(permanentlyDeleteItem).toHaveBeenCalledWith({ data: { id: 'item' } })
  expect(deleteInbox).not.toHaveBeenCalled()
})
it('deletes an inbox item through the inbox action, reporting the server count', async () => {
  const success = vi.spyOn(toast, 'success')
  // The item was already gone, for example deleted from another tab.
  vi.mocked(deleteInbox)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(0)
  editor = { ...editor, status: 'inbox' }
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Delete item' }))
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Permanently delete this item?',
  })
  const confirm = within(dialog).getByRole('button', {
    name: 'Delete permanently',
  })
  fireEvent.click(confirm)
  expect((await within(dialog).findByRole('alert')).textContent).toBe(
    'Could not delete. Please try again.',
  )
  expect(success).not.toHaveBeenCalled()
  fireEvent.click(confirm)
  expect(await screen.findByText('Gallery home')).toBeTruthy()
  expect(deleteInbox).toHaveBeenLastCalledWith({ data: { ids: ['item'] } })
  expect(success).toHaveBeenCalledExactlyOnceWith('Deleted 0 items.')
  expect(permanentlyDeleteItem).not.toHaveBeenCalled()
})
it('keeps the delete dialog open when deletion fails and allows a retry', async () => {
  vi.mocked(permanentlyDeleteItem)
    .mockRejectedValueOnce(new Error('R2 unavailable'))
    .mockResolvedValueOnce(undefined)
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Delete item' }))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Delete permanently' }),
  )
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.getByRole('alertdialog')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Delete permanently' }))
  expect(await screen.findByText('Gallery home')).toBeTruthy()
})

it('suggests existing tags and allows creating a new tag', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
  const input = screen.getByRole('combobox', { name: 'Tags' })
  act(() => input.focus())
  fireEvent.change(input, { target: { value: 'pos' } })
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name: 'poster' }))
  fireEvent.change(input, { target: { value: 'new tag' } })
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.click(
    await screen.findByRole('option', { name: 'Create “new tag”' }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(saveItemEdits).toHaveBeenCalledWith({
      data: expect.objectContaining({ tags: ['warm', 'poster', 'new tag'] }),
    }),
  )
})

it.each(['published', 'inbox'] as const)(
  'preserves unsaved edits by disabling visibility changes while editing a %s item',
  async status => {
    editor.status = status
    await open()
    const label = status === 'published' ? 'Move to inbox' : 'Publish item'
    expect(
      elementOf(HTMLButtonElement, screen.getByRole('button', { name: label }))
        .disabled,
    ).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Unsaved title' },
    })
    fireEvent.change(screen.getByLabelText('Note'), {
      target: { value: 'Unsaved note' },
    })
    const visibility = elementOf(
      HTMLButtonElement,
      screen.getByRole('button', {
        name: label,
      }),
    )
    expect(visibility.disabled).toBe(true)
    fireEvent.click(visibility)
    expect(changeItemVisibility).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue('Unsaved title')).toBeTruthy()
    expect(screen.getByDisplayValue('Unsaved note')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(saveItemEdits).toHaveBeenCalledWith({
        data: expect.objectContaining({
          note: 'Unsaved note',
          title: 'Unsaved title',
        }),
      }),
    )
    await waitFor(() =>
      expect(
        elementOf(
          HTMLButtonElement,
          screen.getByRole('button', { name: label }),
        ).disabled,
      ).toBe(false),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel editing' }))
    expect(
      elementOf(HTMLButtonElement, screen.getByRole('button', { name: label }))
        .disabled,
    ).toBe(false)
  },
)
it('keeps edit errors out of the delete dialog and preserves them after cancellation', async () => {
  vi.mocked(saveItemEdits).mockRejectedValueOnce(new Error('Save failed'))
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('alert')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Delete item' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(within(dialog).queryByRole('alert')).toBeNull()
  expect(permanentlyDeleteItem).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(screen.getByRole('alert').textContent).toContain('Could not update')
})
it('clears a failed delete error when cancelling or reopening the confirmation', async () => {
  vi.mocked(permanentlyDeleteItem).mockRejectedValueOnce(
    new Error('Delete failed'),
  )
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Delete item' }))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Delete permanently' }),
  )
  expect(await screen.findByRole('alert')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Delete item' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(within(dialog).queryByRole('alert')).toBeNull()
  expect(permanentlyDeleteItem).toHaveBeenCalledTimes(1)
})

it('validates credit inline, blocks invalid submits and revalidates corrections', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
  const credit = screen.getByLabelText('Credit URL')
  fireEvent.change(credit, { target: { value: 'javascript:alert(1)' } })
  fireEvent.blur(credit)
  expect(await screen.findByText('Use an http(s) credit URL.')).toBeTruthy()
  expect(credit.getAttribute('aria-invalid')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(saveItemEdits).not.toHaveBeenCalled())
  fireEvent.change(credit, { target: { value: 'https://example.com/artist' } })
  await waitFor(() =>
    expect(screen.queryByText('Use an http(s) credit URL.')).toBeNull(),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(saveItemEdits).toHaveBeenCalledWith({
      data: expect.objectContaining({
        creditUrl: 'https://example.com/artist',
      }),
    }),
  )
})
it('resets field values and validation when editing is cancelled', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
  fireEvent.change(screen.getByLabelText('Title'), {
    target: { value: 'Unsaved' },
  })
  const credit = screen.getByLabelText('Credit URL')
  fireEvent.change(credit, { target: { value: 'invalid' } })
  fireEvent.blur(credit)
  expect(await screen.findByText('Use an http(s) credit URL.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel editing' }))
  fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
  expect(
    elementOf(HTMLInputElement, screen.getByLabelText('Title')).value,
  ).toBe('Original')
  expect(
    elementOf(HTMLInputElement, screen.getByLabelText('Credit URL')).value,
  ).toBe('')
  expect(screen.queryByText('Use an http(s) credit URL.')).toBeNull()
  expect(saveItemEdits).not.toHaveBeenCalled()
})
it('uses form submission state to disable controls and prevent duplicate saves', async () => {
  let finish: (() => void) | undefined
  vi.mocked(saveItemEdits).mockImplementation(
    () =>
      new Promise<void>(resolve => {
        finish = resolve
      }),
  )
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
  const title = screen.getByLabelText('Title')
  fireEvent.change(title, { target: { value: 'Updated' } })
  const submit = screen.getByRole('button', { name: 'Save changes' })
  fireEvent.click(submit)
  await waitFor(() => expect(saveItemEdits).toHaveBeenCalledTimes(1))
  expect(
    elementOf(
      HTMLButtonElement,
      screen.getByRole('button', { name: 'Saving…' }),
    ).disabled,
  ).toBe(true)
  expect(
    elementOf(
      HTMLButtonElement,
      screen.getByRole('button', {
        name: 'Cancel editing',
      }),
    ).disabled,
  ).toBe(true)
  expect(
    elementOf(
      HTMLButtonElement,
      screen.getByRole('button', { name: 'Delete item' }),
    ).disabled,
  ).toBe(true)
  fireEvent.submit(elementOf(HTMLFormElement, title.closest('form')))
  expect(saveItemEdits).toHaveBeenCalledTimes(1)
  await act(async () => finish?.())
  expect(await screen.findByRole('button', { name: 'Edit item' })).toBeTruthy()
})

it.each(['poster', 'random'])(
  'selects %s with Enter without saving edits',
  async tag => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Edit item' }))
    const input = screen.getByRole('combobox', { name: 'Tags' })
    act(() => input.focus())
    fireEvent.input(input, {
      data: tag,
      inputType: 'insertText',
      target: { value: tag },
    })
    const option = await screen.findByRole('option', {
      name: tag === 'poster' ? tag : `Create “${tag}”`,
    })
    await waitFor(() =>
      expect(option.hasAttribute('data-highlighted')).toBe(true),
    )
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false)
    expect(screen.getByLabelText(`Remove ${tag}`)).toBeTruthy()
    expect(saveItemEdits).not.toHaveBeenCalled()
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(saveItemEdits).toHaveBeenCalledWith({
        data: expect.objectContaining({ tags: ['warm', tag] }),
      }),
    )
  },
)

function press(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}
function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
function fieldValue(label: string) {
  const control = screen.getByLabelText(label)
  return control instanceof HTMLTextAreaElement
    ? control.value
    : elementOf(HTMLInputElement, control).value
}
function queryClientOf(router: Awaited<ReturnType<typeof open>>) {
  return router.options.context.queryClient
}
/** Another writer, such as an agent, edits the item and the page refetches. */
async function editElsewhere(
  router: Awaited<ReturnType<typeof open>>,
  change: Partial<ItemEditorData>,
) {
  editor = { ...editor, ...change }
  item = { ...item, description: 'Changed elsewhere' }
  editor.description = item.description
  await act(() => queryClientOf(router).invalidateQueries())
  await screen.findByText('Changed elsewhere', { selector: 'p' })
}

it.each(['/items/item?edit=true', '/items/item'])(
  'closes the form on %s when the saved item arrives before the save settles',
  async url => {
    storeSaves()
    const router = await open(true, url)
    // The first load of the collections is over, so only the refetch is held.
    await screen.findByText('No collections yet.', { exact: false })
    if (url === '/items/item') {
      press('Edit item')
    }
    // A save settles after every query is refetched. Holding another query
    // shows the saved item on the page while the save is still pending.
    let release: () => void = () => undefined
    vi.mocked(getItemCollections).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          release = () => resolve([])
        }),
    )
    fill('Title', 'Saved')
    press('Save changes')
    expect(await screen.findByRole('heading', { name: 'Saved' })).toBeTruthy()
    expect(router.state.location.href).toBe(url)
    expect(queryClientOf(router).isMutating()).toBe(1)

    await act(async () => release())
    await waitFor(() => expect(queryClientOf(router).isMutating()).toBe(0))

    expect(screen.queryByLabelText('Title')).toBeNull()
    expect(screen.getByRole('button', { name: 'Edit item' })).toBeTruthy()
    expect(router.state.location.search).toEqual({})
  },
)
it('starts every edit after a save from the values just saved', async () => {
  storeSaves()
  await open(true, '/items/item?edit=true')
  fill('Title', 'First save')
  press('Save changes')
  await screen.findByRole('button', { name: 'Edit item' })

  press('Edit item')
  expect(fieldValue('Title')).toBe('First save')
  fill('Note', 'Second save')
  press('Save changes')
  await screen.findByRole('button', { name: 'Edit item' })
  expect(saveItemEdits).toHaveBeenLastCalledWith({
    data: expect.objectContaining({ note: 'Second save', title: 'First save' }),
  })

  press('Edit item')
  fill('Title', 'Abandoned')
  press('Cancel editing')
  press('Edit item')
  expect(fieldValue('Title')).toBe('First save')
  expect(fieldValue('Note')).toBe('Second save')
})
it('keeps the form open with the edits and an error when a save fails', async () => {
  vi.mocked(saveItemEdits).mockRejectedValueOnce(new Error('Save failed'))
  const router = await open(true, '/items/item?edit=true')
  fill('Title', 'Not stored')
  press('Save changes')

  expect((await screen.findByRole('alert')).textContent).toBe(
    'Could not update the item. Please try again.',
  )
  expect(fieldValue('Title')).toBe('Not stored')
  expect(router.state.location.search).toEqual({ edit: true })
  fireEvent.click(screen.getByRole('link', { name: 'Gallery' }))
  expect(
    await screen.findByRole('alertdialog', { name: 'Discard changes?' }),
  ).toBeTruthy()
})
it('keeps unsaved edits and follows the other fields when the item changes elsewhere', async () => {
  storeSaves()
  const router = await open()
  press('Edit item')
  fill('Title', 'Unsaved')
  fireEvent.blur(screen.getByLabelText('Note'))
  await editElsewhere(router, { note: 'From an agent', tags: ['agent'] })
  expect(fieldValue('Title')).toBe('Unsaved')
  expect(fieldValue('Note')).toBe('From an agent')
  expect(screen.getByLabelText('Remove agent')).toBeTruthy()

  press('Save changes')
  await screen.findByRole('button', { name: 'Edit item' })
  expect(saveItemEdits).toHaveBeenCalledExactlyOnceWith({
    data: expect.objectContaining({
      note: 'From an agent',
      tags: ['agent'],
      title: 'Unsaved',
    }),
  })
})
it('cancels to the latest item when it changed elsewhere during the edit', async () => {
  const router = await open()
  press('Edit item')
  fill('Title', 'Unsaved')
  await editElsewhere(router, { title: 'From an agent' })
  press('Cancel editing')
  press('Edit item')
  expect(fieldValue('Title')).toBe('From an agent')
})
/** Removes a tag and picks it again, which puts it last in the field. */
async function putBackTag(tag: string) {
  fireEvent.click(screen.getByLabelText(`Remove ${tag}`))
  expect(screen.queryByLabelText(`Remove ${tag}`)).toBeNull()
  const input = screen.getByRole('combobox', { name: 'Tags' })
  act(() => input.focus())
  fireEvent.change(input, { target: { value: tag } })
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name: tag }))
  expect(await screen.findByLabelText(`Remove ${tag}`)).toBeTruthy()
}
it('follows the item in a field changed and put back before it changes elsewhere', async () => {
  storeSaves()
  editor.tags = ['poster', 'warm']
  const router = await open()
  press('Edit item')
  fill('Title', 'Unsaved')
  fill('Note', 'Changed')
  fill('Note', 'A note')
  await putBackTag('poster')
  // The second change checks that the first one became the new starting point.
  await editElsewhere(router, { note: 'First change', tags: ['first'] })
  expect(fieldValue('Note')).toBe('First change')
  expect(screen.getByLabelText('Remove first')).toBeTruthy()
  editor = { ...editor, note: 'Second change', tags: ['second'] }
  await act(() => queryClientOf(router).invalidateQueries())
  await waitFor(() => expect(fieldValue('Note')).toBe('Second change'))
  expect(fieldValue('Title')).toBe('Unsaved')

  press('Save changes')
  await screen.findByRole('button', { name: 'Edit item' })
  expect(saveItemEdits).toHaveBeenCalledExactlyOnceWith({
    data: expect.objectContaining({
      note: 'Second change',
      tags: ['second'],
      title: 'Unsaved',
    }),
  })
})
it('saves the latest value of a field put back after it changed elsewhere', async () => {
  storeSaves()
  const router = await open()
  press('Edit item')
  fill('Title', 'Unsaved')
  fill('Note', 'Changed')
  await editElsewhere(router, { note: 'From an agent' })
  expect(fieldValue('Note')).toBe('Changed')
  fill('Note', 'A note')

  press('Save changes')
  await screen.findByRole('button', { name: 'Edit item' })
  expect(saveItemEdits).toHaveBeenCalledExactlyOnceWith({
    data: expect.objectContaining({ note: 'From an agent', title: 'Unsaved' }),
  })
})
it.each(['Mine', 'First change'])(
  'keeps an edit when the item changes elsewhere to %s and then changes again',
  async firstChange => {
    storeSaves()
    const router = await open()
    press('Edit item')
    fill('Note', 'Mine')
    await editElsewhere(router, { note: firstChange })
    editor = { ...editor, note: 'Second change', title: 'Second title' }
    await act(() => queryClientOf(router).invalidateQueries())
    await waitFor(() => expect(fieldValue('Title')).toBe('Second title'))
    expect(fieldValue('Note')).toBe('Mine')

    press('Save changes')
    await screen.findByRole('button', { name: 'Edit item' })
    expect(saveItemEdits).toHaveBeenCalledExactlyOnceWith({
      data: expect.objectContaining({ note: 'Mine', title: 'Second title' }),
    })
  },
)
it('follows the item again after the first edit when it changed before it', async () => {
  storeSaves()
  const router = await open()
  press('Edit item')
  await editElsewhere(router, { note: 'First change', tags: ['first'] })
  expect(fieldValue('Note')).toBe('First change')
  fill('Title', 'Unsaved')
  editor = { ...editor, note: 'Second change', tags: ['second'] }
  await act(() => queryClientOf(router).invalidateQueries())
  await waitFor(() => expect(fieldValue('Note')).toBe('Second change'))
  expect(screen.getByLabelText('Remove second')).toBeTruthy()

  press('Save changes')
  await screen.findByRole('button', { name: 'Edit item' })
  expect(saveItemEdits).toHaveBeenCalledExactlyOnceWith({
    data: expect.objectContaining({
      note: 'Second change',
      tags: ['second'],
      title: 'Unsaved',
    }),
  })
})
it('keeps the edits of a failed save when the item changes elsewhere', async () => {
  vi.mocked(saveItemEdits).mockRejectedValueOnce(new Error('Save failed'))
  const router = await open(true, '/items/item?edit=true')
  fill('Title', 'Not stored')
  press('Save changes')
  await screen.findByRole('alert')
  await editElsewhere(router, { note: 'From an agent', title: 'Not stored' })
  await editElsewhere(router, { title: 'Theirs' })
  expect(fieldValue('Title')).toBe('Not stored')
  expect(fieldValue('Note')).toBe('From an agent')

  storeSaves()
  press('Save changes')
  await screen.findByRole('button', { name: 'Edit item' })
  expect(saveItemEdits).toHaveBeenLastCalledWith({
    data: expect.objectContaining({
      note: 'From an agent',
      title: 'Not stored',
    }),
  })
})
