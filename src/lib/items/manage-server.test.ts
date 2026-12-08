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
import { ownerFromHeaders, storage } from '@/test/server-env'

vi.mock('cloudflare:workers', async () =>
  (await import('@/test/server-env')).createWorkersFake(),
)
vi.mock('@/lib/auth/request', async () =>
  (await import('@/test/server-env')).createAuthRequestFake(),
)
vi.mock('@tanstack/react-start/server', async () =>
  (await import('@/test/server-env')).createStartServerFake(),
)

// Owner gating is tested through the exported server functions; the fake
// runs their declared middleware before validation and the handler.
vi.mock('@tanstack/react-start', async () =>
  (await import('@/test/server-functions')).createServerFunctionFake(),
)

const db = { prepare: vi.fn() }
const bucket = { delete: vi.fn(), put: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  storage.db = db as unknown as D1Database
  storage.bucket = bucket as unknown as typeof storage.bucket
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
