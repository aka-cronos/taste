import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  deleteInbox,
  discardInbox,
  publishInbox,
} from '@/lib/items/inbox-server'
import type { OwnerItem } from '@/lib/items/model'
import { renderWithRouter } from '@/test/router'
import { InboxView } from './inbox-view'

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
vi.mock('@/lib/items/server', () => ({ getGalleryItem: vi.fn() }))
vi.mock('@/lib/items/inbox-server', () => ({
  deleteInbox: vi.fn(),
  discardInbox: vi.fn(),
  publishInbox: vi.fn(),
}))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(publishInbox).mockResolvedValue(1)
  vi.mocked(discardInbox).mockResolvedValue(1)
  vi.mocked(deleteInbox).mockResolvedValue(1)
})
afterEach(cleanup)

const EMPTY_INBOX = /Your inbox is empty/u
const REMEMBERS_SOURCE =
  /Taste remembers the source so agents won't save it again\. You can undo that in Discarded\./u
const REMEMBERS_NOTHING =
  /Permanently deletes the item and its image\. Taste does not remember it, so agents may save it again\./u
const HELP_LINE = /Discard what doesn't, and agents won't save it again/u

function item(fields: Partial<OwnerItem> & { id: string }): OwnerItem {
  return {
    credit: null,
    creditAuthor: null,
    creditUrl: null,
    description: '',
    image: null,
    media: [],
    note: null,
    origin: 'agent',
    publishedAt: 1,
    sourceUrl: null,
    status: 'inbox',
    tags: [],
    title: null,
    type: 'note',
    ...fields,
  }
}

const items = [
  item({
    description: 'Warm brutalist poster',
    id: 'poster',
    sourceUrl: 'https://www.example.com/p/1',
    tags: ['brutalism', 'poster'],
    title: 'Poster',
    type: 'image',
  }),
  item({ id: 'note', origin: 'manual', title: 'Hidden note' }),
]

async function open(overrides: Partial<Parameters<typeof InboxView>[0]> = {}) {
  await renderWithRouter(
    <InboxView count={items.length} items={items} {...overrides} />,
  )
  return {
    onDelete: deleteInbox,
    onDiscard: discardInbox,
    onPublish: publishInbox,
  }
}

function row(name: string) {
  const link = screen.getAllByRole('link', { name }).at(0)
  const li = link?.closest('li')
  if (!li) {
    throw new Error(`No row for ${name}`)
  }
  return within(li)
}

it('shows each item with its origin, description, tags and an edit link', async () => {
  await open()
  const poster = row('Poster')
  expect(poster.getByText('Saved by an agent')).toBeTruthy()
  expect(poster.getByText('Warm brutalist poster')).toBeTruthy()
  expect(poster.getAllByRole('listitem').map(tag => tag.textContent)).toEqual([
    'brutalism',
    'poster',
  ])
  expect(poster.getByRole('link', { name: 'example.com' })).toBeTruthy()
  expect(poster.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe(
    '/items/poster?edit=true#edit',
  )
  expect(row('Hidden note').getByText('Added by you')).toBeTruthy()
})

it('publishes one item', async () => {
  const { onPublish } = await open()
  fireEvent.click(row('Poster').getByRole('button', { name: 'Publish' }))
  await waitFor(() =>
    expect(onPublish).toHaveBeenCalledWith({ data: { ids: ['poster'] } }),
  )
})

it('bulk publishes the selected items', async () => {
  const { onPublish } = await open()
  const publish = screen.getByRole('button', { name: 'Publish selected' })
  expect(publish.hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
  expect(screen.getByText('2 selected')).toBeTruthy()
  fireEvent.click(publish)
  await waitFor(() =>
    expect(onPublish).toHaveBeenCalledWith({
      data: { ids: ['poster', 'note'] },
    }),
  )
})

it('bulk discards the selected items only after confirmation', async () => {
  const { onDiscard } = await open()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Hidden note' }))
  fireEvent.click(screen.getByRole('button', { name: 'Discard selected' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(within(dialog).getByText('Discard 1 item?')).toBeTruthy()
  expect(within(dialog).getByText(REMEMBERS_SOURCE)).toBeTruthy()
  expect(onDiscard).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Discard' }))
  await waitFor(() =>
    expect(onDiscard).toHaveBeenCalledWith({ data: { ids: ['note'] } }),
  )
})

// Some items can change elsewhere meanwhile, so the server count wins.
it.each([
  [
    'Publish selected',
    null,
    publishInbox,
    1,
    'Published 1 item to your gallery.',
  ],
  ['Discard selected', 'Discard', discardInbox, 0, 'Discarded 0 items.'],
  ['Delete selected', 'Delete permanently', deleteInbox, 1, 'Deleted 1 item.'],
] as const)(
  'reports the server count for %s when fewer items changed than were selected',
  async (button, confirmation, request, changed, message) => {
    const success = vi.spyOn(toast, 'success')
    vi.mocked(request).mockResolvedValueOnce(changed)
    await open()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
    fireEvent.click(screen.getByRole('button', { name: button }))
    if (confirmation) {
      const dialog = await screen.findByRole('alertdialog')
      fireEvent.click(
        within(dialog).getByRole('button', { name: confirmation }),
      )
    }
    await waitFor(() => expect(success).toHaveBeenCalledWith(message))
    expect(request).toHaveBeenCalledWith({ data: { ids: ['poster', 'note'] } })
  },
)

it('reports a failed action and keeps the items', async () => {
  vi.mocked(publishInbox).mockRejectedValueOnce(new Error('offline'))
  await open()
  fireEvent.click(row('Poster').getByRole('button', { name: 'Publish' }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Could not publish. Please try again.',
  )
  expect(row('Poster')).toBeTruthy()
})

it('explains an empty inbox', async () => {
  await open({ count: 0, items: [] })
  expect(screen.getByText(EMPTY_INBOX)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Publish selected' })).toBeNull()
})

it('explains discarding and links to what was discarded', async () => {
  await open()
  expect(screen.getByText(HELP_LINE)).toBeTruthy()
  expect(
    screen.getByRole('link', { name: 'Discarded' }).getAttribute('href'),
  ).toBe('/inbox/discarded')
})

it('deletes one item without discarding it, after confirmation', async () => {
  const { onDelete, onDiscard } = await open()
  fireEvent.click(row('Poster').getByRole('button', { name: 'Delete' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(within(dialog).getByText('Delete 1 item?')).toBeTruthy()
  expect(within(dialog).getByText(REMEMBERS_NOTHING)).toBeTruthy()
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Delete permanently' }),
  )
  await waitFor(() =>
    expect(onDelete).toHaveBeenCalledWith({ data: { ids: ['poster'] } }),
  )
  expect(onDiscard).not.toHaveBeenCalled()
})

it('bulk deletes the selected items', async () => {
  const { onDelete } = await open()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
  fireEvent.click(screen.getByRole('button', { name: 'Delete selected' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(within(dialog).getByText('Delete 2 items?')).toBeTruthy()
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Delete permanently' }),
  )
  await waitFor(() =>
    expect(onDelete).toHaveBeenCalledWith({
      data: { ids: ['poster', 'note'] },
    }),
  )
})

it('keeps the selection and offers a retry after a failed confirmed removal', async () => {
  vi.mocked(discardInbox).mockRejectedValueOnce(new Error('offline'))
  await open()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Hidden note' }))
  fireEvent.click(screen.getByRole('button', { name: 'Discard selected' }))
  const dialog = await screen.findByRole('alertdialog')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Discard' }))
  expect((await within(dialog).findByRole('alert')).textContent).toBe(
    'Could not discard. Please try again.',
  )
  expect(screen.getByText('1 selected')).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Discard' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(discardInbox).toHaveBeenCalledTimes(2)
  expect(screen.queryByText('1 selected')).toBeNull()
})

it('disables inbox actions and prevents a second publish while a request is pending', async () => {
  let finish!: (count: number) => void
  vi.mocked(publishInbox).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  await open()
  const publish = row('Poster').getByRole('button', { name: 'Publish' })
  fireEvent.click(publish)
  fireEvent.click(publish)
  await waitFor(() => expect(publish.hasAttribute('disabled')).toBe(true))
  expect(
    screen
      .getByRole('checkbox', { name: 'Select all' })
      .getAttribute('aria-disabled'),
  ).toBe('true')
  expect(publishInbox).toHaveBeenCalledOnce()
  finish(1)
  await waitFor(() => expect(publish.hasAttribute('disabled')).toBe(false))
})

it('shows the preview of an image, or the original without one', async () => {
  const image = { height: null, url: '/media/k/full', width: null }
  await open({
    items: [
      item({ id: 'a', image: { ...image, previewUrl: '/media/k/small' } }),
      item({ id: 'b', image }),
    ],
  })
  expect(
    [...document.querySelectorAll('img')].map(img => img.getAttribute('src')),
  ).toEqual(['/media/k/small', '/media/k/full'])
})

it.each([
  [0, 'Nothing to review.'],
  [1, '1 item waiting. Only you can see them.'],
  [2, '2 items waiting. Only you can see them.'],
  [250, '250 items waiting. Only you can see them.'],
])(
  'counts every waiting item, not only the listed ones (%i)',
  async (count, status) => {
    await open({ count })
    expect(screen.getByText(status)).toBeTruthy()
  },
)
