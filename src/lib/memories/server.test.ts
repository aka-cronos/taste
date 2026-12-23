// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ownerItems } from '@/lib/items/store'
import {
  createMemory,
  deleteMemories,
  discardMemories,
  editMemory,
  listMemories,
  publishMemories,
} from '@/lib/memories/server'
import { ownerMemories } from '@/lib/memories/store'
import { createTestD1 } from '@/test/d1'
import { addItem, fakeBucket } from '@/test/items'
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
vi.mock('@tanstack/react-start', async () =>
  (await import('@/test/server-functions')).createServerFunctionFake(),
)

beforeEach(() => {
  storage.db = createTestD1().db
  storage.bucket = fakeBucket()
  ownerFromHeaders.mockResolvedValue({ email: 'owner@example.com' })
})

describe('without an owner session', () => {
  it.each([
    ['list', listMemories],
    ['create', createMemory],
    ['edit', editMemory],
    ['publish', publishMemories],
    ['discard', discardMemories],
    ['delete', deleteMemories],
  ])('rejects %s before touching storage', async (_, call) => {
    ownerFromHeaders.mockResolvedValue(null)
    const prepare = vi.spyOn(storage.db, 'prepare')
    await expect(callUnchecked(call, { id: 'x' })).rejects.toMatchObject({
      status: 401,
    })
    expect(prepare).not.toHaveBeenCalled()
  })
})

describe('the owner', () => {
  const published = () => listMemories({ data: { status: 'published' } })

  it('writes a memory, published at once, and edits its text and evidence', async () => {
    const items = ownerItems({ bucket: storage.bucket, db: storage.db })
    const item = await addItem(items)
    const { id } = await createMemory({ data: { text: ' Warm palettes ' } })
    expect(await published()).toMatchObject([
      { evidence: [], id, origin: 'manual', text: 'Warm palettes' },
    ])
    await editMemory({
      data: { evidence: [item.id, item.id], id, text: 'Muted palettes' },
    })
    expect(await published()).toMatchObject([
      { evidence: [item.id], id, text: 'Muted palettes' },
    ])
  })

  it('cannot write an empty or long text, or cite more than 5 items', async () => {
    const evidence = ['1', '2', '3', '4', '5', '6']
    for (const data of [
      { text: '  ' },
      { text: 'a'.repeat(501) },
      { evidence, text: 'Six' },
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: check each input separately
      await expect(createMemory({ data })).rejects.toThrow()
    }
    // An edit without evidence would silently clear it.
    await expect(
      editMemory({ data: { id: 'x', text: 'Warm' } }),
    ).rejects.toThrow('evidence')
    expect(await published()).toEqual([])
  })

  it('publishes, discards and deletes several at once', async () => {
    const memories = ownerMemories(storage.db)
    const propose = async (text: string) =>
      (await memories.save({ evidence: [], text }, 'agent')).id
    const [a, b, c, d, e] = [
      await propose('A'),
      await propose('B'),
      await propose('C'),
      await propose('D'),
      await propose('E'),
    ]
    expect(await publishMemories({ data: { ids: [a, b] } })).toBe(2)
    expect(await discardMemories({ data: { ids: [c, d] } })).toBe(2)
    expect(await deleteMemories({ data: { ids: [e, a] } })).toBe(2)
    expect(await listMemories({ data: { status: 'inbox' } })).toEqual([])
    expect(await published()).toMatchObject([{ id: b }])
    await expect(publishMemories({ data: { ids: [] } })).rejects.toThrow()
  })
})
