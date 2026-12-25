// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ownerItems } from '@/lib/items/store'
import {
  createMemory,
  deleteMemories,
  discardMemories,
  editMemory,
  listMemories,
  listMemoryEvidence,
  publishMemories,
} from '@/lib/memories/server'
import { ownerMemories } from '@/lib/memories/store'
import { createTestD1 } from '@/test/d1'
import { addItem, fakeBucket } from '@/test/items'
import { ownerFromHeaders, storage } from '@/test/server-env'
import { callUnchecked } from '@/test/server-functions'

vi.unmock('@/lib/memories/server')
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
    ['list evidence', listMemoryEvidence],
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
  /** Adds a memory that must be accepted. */
  async function add(text: string) {
    const memory = await createMemory({ data: { text } })
    if ('fieldErrors' in memory) {
      throw new Error('The memory was not saved.')
    }
    return memory
  }
  const published = () => listMemories({ data: { status: 'published' } })

  it('writes a memory, published at once, and edits its text and evidence', async () => {
    const items = ownerItems({ bucket: storage.bucket, db: storage.db })
    const item = await addItem(items)
    const { id } = await add(' Warm palettes ')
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

  it('says which field a memory cannot be saved with, and saves nothing', async () => {
    const { id } = await add('Warm palettes')
    const other = await add('Big type')
    const duplicate = {
      fieldErrors: { text: 'This memory is already in the taste profile.' },
    }
    expect(await createMemory({ data: { text: 'warm  PALETTES' } })).toEqual(
      duplicate,
    )
    expect(
      await editMemory({
        data: { evidence: [], id: other.id, text: 'Warm palettes' },
      }),
    ).toEqual(duplicate)
    expect(
      await editMemory({ data: { evidence: ['gone'], id, text: 'Warm' } }),
    ).toEqual({
      fieldErrors: { evidence: 'These evidence items do not exist: gone.' },
    })
    expect(
      await editMemory({ data: { evidence: [], id: 'gone', text: 'Bold' } }),
    ).toEqual({ fieldErrors: { text: 'This memory no longer exists.' } })
    expect((await published()).map(({ text }) => text).sort()).toEqual([
      'Big type',
      'Warm palettes',
    ])
  })

  it('reads each evidence item of the memories with a status once', async () => {
    const items = ownerItems({ bucket: storage.bucket, db: storage.db })
    const shared = await addItem(items, { title: 'Shared' })
    const pending = await addItem(items, { status: 'inbox', title: 'Pending' })
    const other = await addItem(items, { title: 'Other' })
    const memories = ownerMemories(storage.db)
    await memories.save(
      { evidence: [shared.id, pending.id], text: 'A' },
      'agent',
    )
    await memories.save({ evidence: [shared.id], text: 'B' }, 'agent')
    await memories.save({ evidence: [other.id], text: 'C' }, 'manual')
    const evidence = await listMemoryEvidence({ data: { status: 'inbox' } })
    expect(evidence).toHaveLength(2)
    expect(evidence).toEqual(
      expect.arrayContaining([
        { id: shared.id, image: null, label: 'Shared', type: shared.type },
        { id: pending.id, image: null, label: 'Pending', type: pending.type },
      ]),
    )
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
