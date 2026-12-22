// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ownerMemories } from '@/lib/memories/store'
import { addItem, createTestStore } from '@/test/items'

let test: ReturnType<typeof createTestStore>
let memories: ReturnType<typeof ownerMemories>

beforeEach(() => {
  test = createTestStore()
  memories = ownerMemories(test.db)
})
afterEach(() => {
  vi.restoreAllMocks()
})

const at = (time: number) => vi.spyOn(Date, 'now').mockReturnValue(time)
const draft = (text: string, evidence: string[] = []) => ({ evidence, text })
const itemId = async () => (await addItem(test.store)).id

describe('saving a memory', () => {
  it('puts an agent’s in the inbox and publishes the owner’s, keeping the evidence order', async () => {
    const [a, b] = [await itemId(), await itemId()]
    at(1000)
    const proposed = await memories.save(
      draft('Warm palettes', [b, a]),
      'agent',
    )
    expect(proposed).toEqual({
      createdAt: 1000,
      evidence: [b, a],
      id: expect.any(String),
      origin: 'agent',
      publishedAt: null,
      status: 'inbox',
      text: 'Warm palettes',
      updatedAt: 1000,
    })
    const manual = await memories.save(draft('Big type'), 'manual')
    expect(manual).toMatchObject({
      evidence: [],
      origin: 'manual',
      publishedAt: 1000,
      status: 'published',
    })
    expect(await memories.list('inbox')).toEqual([proposed])
    expect(await memories.list('published')).toEqual([manual])
  })

  it('rejects the same text in any status, ignoring case, width and spacing', async () => {
    await memories.save(draft('Warm palettes'), 'agent')
    await memories.save(draft('Big type'), 'manual')
    for (const origin of ['agent', 'manual'] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: one origin at a time
      await expect(
        memories.save(draft('  WARM\n palettes '), origin),
      ).rejects.toThrow('already waiting in the inbox')
      await expect(memories.save(draft('Ｂig type'), origin)).rejects.toThrow(
        'already in the taste profile',
      )
    }
    expect(await memories.list('inbox')).toHaveLength(1)
    expect(await memories.list('published')).toHaveLength(1)
  })

  it('names every evidence item that does not exist, and saves nothing', async () => {
    const saved = await itemId()
    await expect(
      memories.save(draft('Warm palettes', ['x', saved, 'y']), 'agent'),
    ).rejects.toThrow('do not exist: x, y.')
    expect(await memories.list('inbox')).toEqual([])
  })

  it('stores at most 500 characters and 5 evidence items', async () => {
    await expect(
      memories.save(draft('a'.repeat(501)), 'manual'),
    ).rejects.toThrow()
    const items = await Promise.all(Array.from({ length: 6 }, itemId))
    await expect(memories.save(draft('Six', items), 'manual')).rejects.toThrow()
    expect(await memories.list('published')).toEqual([])
  })
})

describe('evidence', () => {
  it('loses a deleted item, while the memory stays', async () => {
    const [a, b, c] = [await itemId(), await itemId(), await itemId()]
    const { id } = await memories.save(draft('Warm', [a, b, c]), 'agent')
    await test.store.remove([b])
    expect(await memories.list('inbox')).toMatchObject([
      { evidence: [a, c], id },
    ])
    await test.store.remove([a, c])
    expect(await memories.list('inbox')).toMatchObject([{ evidence: [], id }])
  })

  it('goes with a deleted memory, while the items stay', async () => {
    const a = await itemId()
    const { id } = await memories.save(draft('Warm', [a]), 'agent')
    expect(await memories.remove([id, 'missing'])).toBe(1)
    expect(await memories.list('inbox')).toEqual([])
    expect(await test.store.get(a)).not.toBeNull()
  })
})

describe('editing a memory', () => {
  it('replaces its text and evidence and keeps its status and dates', async () => {
    const [a, b] = [await itemId(), await itemId()]
    at(1000)
    const memory = await memories.save(draft('Warm', [a, b]), 'agent')
    at(2000)
    const edited = await memories.edit(memory.id, draft('WARM', [b]))
    expect(edited).toEqual({
      ...memory,
      evidence: [b],
      text: 'WARM',
      updatedAt: 2000,
    })
    expect(await memories.list('inbox')).toEqual([edited])
  })

  it('changes nothing when the edit is rejected', async () => {
    const a = await itemId()
    const memory = await memories.save(draft('Warm', [a]), 'manual')
    await memories.save(draft('Big type'), 'agent')
    await expect(memories.edit(memory.id, draft('big type'))).rejects.toThrow(
      'already waiting in the inbox',
    )
    await expect(memories.edit(memory.id, draft('New', ['x']))).rejects.toThrow(
      'do not exist: x.',
    )
    await expect(memories.edit('missing', draft('New'))).rejects.toThrow(
      'no longer exists',
    )
    expect(await memories.list('published')).toEqual([memory])
  })
})

describe('reviewing the inbox', () => {
  it('publishes inbox memories once', async () => {
    const { id } = await memories.save(draft('Warm'), 'agent')
    at(5000)
    expect(await memories.publish([id, 'missing'])).toBe(1)
    expect(await memories.list('published')).toMatchObject([
      { id, origin: 'agent', publishedAt: 5000 },
    ])
    at(6000)
    expect(await memories.publish([id])).toBe(0)
    expect(await memories.list('published')).toMatchObject([
      { publishedAt: 5000 },
    ])
  })

  it('discards inbox memories only, and agents cannot propose them again', async () => {
    const a = await memories.save(draft('Warm'), 'agent')
    const b = await memories.save(draft('Neon'), 'agent')
    const kept = await memories.save(draft('Big type'), 'manual')
    expect(await memories.discard([a.id, b.id, kept.id])).toBe(2)
    expect(await memories.list('inbox')).toEqual([])
    expect(await memories.list('published')).toEqual([kept])
    await expect(memories.save(draft(' warm '), 'agent')).rejects.toThrow(
      'discarded',
    )
  })

  it('remembers nothing about deleted memories', async () => {
    const { id } = await memories.save(draft('Warm'), 'agent')
    await memories.remove([id])
    expect(await memories.save(draft('Warm'), 'agent')).toMatchObject({
      status: 'inbox',
    })
  })

  it('lets the owner write a discarded text, which forgets the discard', async () => {
    for (const text of ['Warm', 'Neon']) {
      // biome-ignore lint/performance/noAwaitInLoops: one memory at a time
      const { id } = await memories.save(draft(text), 'agent')
      await memories.discard([id])
    }
    const { id } = await memories.save(draft('warm'), 'manual')
    // A rejected edit keeps the discard.
    await expect(memories.edit(id, draft('Neon', ['x']))).rejects.toThrow()
    expect((await memories.profile()).notMyTaste).toEqual(['Neon'])
    await memories.edit(id, draft('neon'))
    expect((await memories.profile()).notMyTaste).toEqual([])
  })

  describe('with an inbox memory edited to a discarded text', () => {
    let id: string
    beforeEach(async () => {
      at(1000)
      const rejected = await memories.save(draft('Warm palettes'), 'agent')
      await memories.discard([rejected.id])
      ;({ id } = await memories.save(draft('Big type'), 'agent'))
      await memories.edit(id, draft('WARM palettes'))
    })

    it('keeps the discard, also after the memory is deleted', async () => {
      expect((await memories.profile()).notMyTaste).toEqual(['Warm palettes'])
      expect(await memories.remove([id])).toBe(1)
      expect((await memories.profile()).notMyTaste).toEqual(['Warm palettes'])
      await expect(
        memories.save(draft('Warm palettes'), 'agent'),
      ).rejects.toThrow('discarded')
    })

    it('forgets only that discard when the memory is published', async () => {
      const other = await memories.save(draft('Neon'), 'agent')
      await memories.discard([other.id])
      expect(await memories.publish([id])).toBe(1)
      expect(await memories.profile()).toMatchObject({
        memories: [{ id, text: 'WARM palettes' }],
        notMyTaste: ['Neon'],
      })
    })

    it('renews the discard when the memory is discarded', async () => {
      at(2000)
      const other = await memories.save(draft('Neon'), 'agent')
      await memories.discard([other.id])
      at(3000)
      expect(await memories.discard([id])).toBe(1)
      expect(await memories.list('inbox')).toEqual([])
      expect((await memories.profile()).notMyTaste).toEqual([
        'WARM palettes',
        'Neon',
      ])
    })
  })
})

describe('the taste profile', () => {
  it('has published memories, newest first, and the 20 latest discards', async () => {
    const item = await itemId()
    for (let i = 1; i <= 21; i += 1) {
      at(i)
      // biome-ignore lint/performance/noAwaitInLoops: discards need distinct times
      const { id } = await memories.save(draft(`Discard ${i}`), 'agent')
      await memories.discard([id])
    }
    at(100)
    const first = await memories.save(draft('First', [item]), 'manual')
    at(200)
    const second = await memories.save(draft('Second'), 'manual')
    await memories.save(draft('Pending'), 'agent')
    expect(await memories.profile()).toEqual({
      memories: [
        { createdAt: 200, evidence: [], id: second.id, text: 'Second' },
        { createdAt: 100, evidence: [item], id: first.id, text: 'First' },
      ],
      notMyTaste: Array.from({ length: 20 }, (_, i) => `Discard ${21 - i}`),
    })
  })
})
