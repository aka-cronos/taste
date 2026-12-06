import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'
import type { OwnerItem } from '@/lib/items/model'
import { renderWithRouter } from '@/test/router'
import { InboxView } from './inbox-view'

vi.mock('@/lib/items/inbox-server', () => ({
  deleteInbox: vi.fn(),
  discardInbox: vi.fn(),
  publishInbox: vi.fn(),
}))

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
  const changed = (ids: string[]) => Promise.resolve(ids.length)
  const onPublish = vi.fn(changed)
  const onDiscard = vi.fn(changed)
  const onDelete = vi.fn(changed)
  await renderWithRouter(
    <InboxView
      count={items.length}
      items={items}
      onDelete={onDelete}
      onDiscard={onDiscard}
      onPublish={onPublish}
      {...overrides}
    />,
  )
  return { onDelete, onDiscard, onPublish }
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
  await waitFor(() => expect(onPublish).toHaveBeenCalledWith(['poster']))
})

it('bulk publishes the selected items', async () => {
  const { onPublish } = await open()
  const publish = screen.getByRole('button', { name: 'Publish selected' })
  expect(publish.hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
  expect(screen.getByText('2 selected')).toBeTruthy()
  fireEvent.click(publish)
  await waitFor(() =>
    expect(onPublish).toHaveBeenCalledWith(['poster', 'note']),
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
  await waitFor(() => expect(onDiscard).toHaveBeenCalledWith(['note']))
})

it('reports how many items the server changed', async () => {
  const success = vi.spyOn(toast, 'success')
  // The note was published elsewhere meanwhile, so only one item changed.
  await open({ onPublish: () => Promise.resolve(1) })
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
  fireEvent.click(screen.getByRole('button', { name: 'Publish selected' }))
  await waitFor(() =>
    expect(success).toHaveBeenCalledWith('Published 1 item to your gallery.'),
  )
})

it('reports a failed action and keeps the items', async () => {
  await open({ onPublish: () => Promise.reject(new Error('offline')) })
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
  await waitFor(() => expect(onDelete).toHaveBeenCalledWith(['poster']))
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
  await waitFor(() => expect(onDelete).toHaveBeenCalledWith(['poster', 'note']))
})
