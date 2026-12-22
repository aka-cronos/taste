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
import { createTestD1 } from '@/test/d1'
import { fakeBucket } from '@/test/items'
import { ownerFromHeaders, storage } from '@/test/server-env'
import { callUnchecked } from '@/test/server-functions'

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

beforeEach(() => {
  vi.clearAllMocks()
  storage.db = createTestD1().db
  storage.bucket = fakeBucket()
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
  const prepare = vi.spyOn(storage.db, 'prepare')
  await expect(callUnchecked(call, { id: 1, ids: ['item'] })).rejects.toThrow()
  expect(prepare).not.toHaveBeenCalled()
  expect(storage.bucket.delete).not.toHaveBeenCalled()
  expect(storage.bucket.put).not.toHaveBeenCalled()
})
