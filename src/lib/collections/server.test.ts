import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createCollection,
  deleteCollection,
  getCollection,
  getCollections,
  getItemCollections,
  listCollectionItems,
  setCollectionMembership,
  updateCollection,
} from '@/lib/collections/server'
import { ownerItems } from '@/lib/items/store'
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
    ['list', getCollections],
    ['detail', getCollection],
    ['items', listCollectionItems],
    ['item collections', getItemCollections],
    ['create', createCollection],
    ['update', updateCollection],
    ['delete', deleteCollection],
    ['membership', setCollectionMembership],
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
  it('needs a name, which is trimmed', async () => {
    await expect(
      createCollection({ data: { description: '', name: '  ' } }),
    ).rejects.toThrow()
    const { id } = await createCollection({
      data: { description: ' Notes ', name: ' Posters ' },
    })
    expect(await getCollection({ data: { id } })).toMatchObject({
      description: 'Notes',
      name: 'Posters',
    })
  })

  it('collects an inbox item, filters and sorts it, then deletes the collection', async () => {
    const items = ownerItems({ bucket: storage.bucket, db: storage.db })
    const item = await addItem(items, { status: 'inbox', tags: ['a'] })
    const { id } = await createCollection({
      data: { description: '', name: 'Posters' },
    })
    await setCollectionMembership({
      data: { collectionId: id, itemId: item.id, member: true },
    })
    expect(await getItemCollections({ data: { id: item.id } })).toEqual([
      { id, member: true, name: 'Posters' },
    ])
    expect(
      await listCollectionItems({
        data: { id, sort: 'title-asc', tags: ['a'] },
      }),
    ).toEqual({ items: [item], nextCursor: null })
    expect(
      await listCollectionItems({ data: { id, tags: ['b'] } }),
    ).toMatchObject({ items: [] })
    expect(
      await listCollectionItems({
        data: { cursor: `1.${'x'.repeat(511)}`, id },
      }),
    ).toMatchObject({ items: [{ id: item.id }] })
    await deleteCollection({ data: { id } })
    expect(await getCollections()).toEqual([])
    expect(await items.get(item.id)).toEqual(item)
  })

  it('is told when the collection to change is gone', async () => {
    await expect(
      updateCollection({ data: { description: '', id: 'x', name: 'A' } }),
    ).rejects.toThrow('no longer exists')
  })
})
