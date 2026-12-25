// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { getBootstrap } from '@/lib/bootstrap'
import { ownerItems } from '@/lib/items/store'
import { ownerMemories } from '@/lib/memories/store'
import { createTestD1 } from '@/test/d1'
import { addItem, fakeBucket } from '@/test/items'
import { ownerFromHeaders, storage } from '@/test/server-env'

vi.unmock('@/lib/bootstrap')
vi.mock('cloudflare:workers', async () =>
  (await import('@/test/server-env')).createWorkersFake(),
)
vi.mock('@/lib/auth/request', async () =>
  (await import('@/test/server-env')).createAuthRequestFake(),
)
vi.mock('@tanstack/react-start/server', async () =>
  (await import('@/test/server-env')).createStartServerFake(),
)
vi.mock('@tanstack/react-start', async () =>
  (await import('@/test/server-functions')).createServerFunctionFake(),
)

beforeEach(async () => {
  storage.db = createTestD1().db
  storage.bucket = fakeBucket()
  const items = ownerItems({ bucket: storage.bucket, db: storage.db })
  await addItem(items, { status: 'inbox' })
  await addItem(items, { status: 'published' })
  const memories = ownerMemories(storage.db)
  await memories.save({ evidence: [], text: 'A' }, 'agent')
  await memories.save({ evidence: [], text: 'B' }, 'agent')
  await memories.save({ evidence: [], text: 'C' }, 'manual')
})

it('counts the items and memories waiting in the owner’s inbox', async () => {
  ownerFromHeaders.mockResolvedValue({ email: 'owner@example.com' })
  expect(await getBootstrap()).toMatchObject({
    inboxCount: 3,
    inboxMemoryCount: 2,
  })
})

it('tells visitors nothing about the inbox', async () => {
  ownerFromHeaders.mockResolvedValue(null)
  expect(await getBootstrap()).toMatchObject({
    inboxCount: 0,
    inboxMemoryCount: 0,
    owner: null,
  })
})
