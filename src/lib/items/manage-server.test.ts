// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { addManualItem } from '@/lib/items/add'
import {
  deleteInbox,
  discardInbox,
  forgetDiscarded,
  getDiscarded,
  getInbox,
  publishInbox,
} from '@/lib/items/inbox-server'
import {
  changeItemVisibility,
  getOwnerItem,
  getOwnerTags,
  permanentlyDeleteItem,
  saveItemEdits,
} from '@/lib/items/manage-server'

const { ownerFromHeaders, db, bucket } = vi.hoisted(() => ({
  bucket: { delete: vi.fn(), put: vi.fn() },
  db: { prepare: vi.fn() },
  ownerFromHeaders: vi.fn(),
}))
vi.mock('cloudflare:workers', () => ({ env: { BUCKET: bucket, DB: db } }))
vi.mock('@/lib/auth/request', () => ({ ownerFromHeaders }))
vi.mock('@tanstack/react-start/server', () => ({
  getRequestHeaders: () => new Headers(),
}))

// Owner gating is tested through the exported server functions; the fake
// runs their declared middleware before validation and the handler.
vi.mock('@tanstack/react-start', async () =>
  (await import('@/test/server-functions')).createServerFunctionFake(),
)

beforeEach(() => {
  vi.clearAllMocks()
  ownerFromHeaders.mockResolvedValue(null)
})
it.each([
  ['add', addManualItem],
  ['edit', saveItemEdits],
  ['visibility', changeItemVisibility],
  ['delete', permanentlyDeleteItem],
  ['private detail', getOwnerItem],
  ['tags', getOwnerTags],
  ['inbox list', getInbox],
  ['inbox publish', publishInbox],
  ['inbox discard', discardInbox],
  ['inbox delete', deleteInbox],
  ['discarded list', getDiscarded],
  ['discarded forget', forgetDiscarded],
])('rejects anonymous %s calls before touching storage', async (_, call) => {
  await expect(
    call({ data: { id: 1, ids: ['item'] } } as never),
  ).rejects.toThrow()
  expect(db.prepare).not.toHaveBeenCalled()
  expect(bucket.delete).not.toHaveBeenCalled()
  expect(bucket.put).not.toHaveBeenCalled()
})
