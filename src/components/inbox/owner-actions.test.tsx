import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DiscardedView } from '@/components/inbox/discarded-view'
import { InboxView } from '@/components/inbox/inbox-view'
import {
  deleteInbox,
  discardInbox,
  forgetDiscarded,
  publishInbox,
} from '@/lib/items/inbox-server'
import type { OwnerItem } from '@/lib/items/model'
import { renderWithRouter } from '@/test/router'

vi.mock('sonner', () => ({ toast: { success: vi.fn() } }))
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
  forgetDiscarded: vi.fn(),
  publishInbox: vi.fn(),
}))
beforeEach(() => vi.resetAllMocks())
afterEach(cleanup)

const items: OwnerItem[] = ['one', 'two'].map(id => ({
  id,
  title: id,
  description: '',
  credit: null,
  creditAuthor: null,
  creditUrl: null,
  image: null,
  note: null,
  origin: 'agent',
  status: 'inbox',
  publishedAt: 1,
  sourceUrl: null,
  tags: [],
  type: 'note',
}))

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
    vi.mocked(request).mockResolvedValue(changed)
    await renderWithRouter(<InboxView count={2} items={items} />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
    fireEvent.click(screen.getByRole('button', { name: button }))
    if (confirmation) {
      const dialog = await screen.findByRole('alertdialog')
      fireEvent.click(
        within(dialog).getByRole('button', { name: confirmation }),
      )
    }
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(message))
    expect(request).toHaveBeenCalledWith({ data: { ids: ['one', 'two'] } })
  },
)

it.each([
  [true, 'Forgot 1 item. Agents can save it again.'],
  [false, 'Forgot 0 items. Agents can save it again.'],
] as const)(
  'reports whether a discarded entry was actually forgotten (%s)',
  async (forgotten, message) => {
    vi.mocked(forgetDiscarded).mockResolvedValue(forgotten)
    await renderWithRouter(
      <DiscardedView
        count={1}
        entries={[
          {
            id: 1,
            discardedAt: 1,
            sourceHost: null,
            sourceUrl: null,
            title: 'Reference',
          },
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Forget Reference' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(message))
  },
)
