import { expect, it } from 'vitest'
import { ownerCollections } from '@/lib/collections/store'
import { ownerItems } from '@/lib/items/store'
import { startColdIsolate } from '@/test/isolate/start'
import { addItem, fakeBucket } from '@/test/items'

/** A cursor that keeps text after the NUL and, being cut, a fingerprint. */
const CUT_PAST_THE_NUL = /poster\0mx+\.[\da-f]{16}\./u

// Runs on D1 because Node 22's `node:sqlite` cuts text at a NUL when it reads
// a row. The cursor would lose the rest of the title, which D1 keeps (#161).
it.each(['deleted', 'renamed'] as const)(
  'title-desc repeats nothing when the last item read holds a NUL and is %s',
  async change => {
    await using isolate = await startColdIsolate({ newDatabase: true })
    const { db } = isolate
    const store = ownerItems({ bucket: fakeBucket(), db })
    const collections = ownerCollections(db)
    const { id } = await collections.create({ description: '', name: 'One' })
    const add = async (letter: string) => {
      const title = `poster\0${letter}${'x'.repeat(120)}`
      const item = await addItem(store, { title })
      await collections.setMembership({
        collectionId: id,
        itemId: item.id,
        member: true,
      })
      return item.id
    }
    const after = await add('a')
    const boundary = await add('m')
    const before = await add('z')

    const sort = 'title-desc'
    const page = await collections.items(id, { limit: 2, sort })
    expect(page.items.map(item => item.id)).toEqual([before, boundary])
    expect(page.nextCursor).toMatch(CUT_PAST_THE_NUL)

    if (change === 'deleted') {
      await store.remove([boundary])
    } else {
      await store.update(boundary, { title: 'zz moved' })
    }
    const { items } = await collections.items(id, {
      cursor: page.nextCursor ?? '',
      sort,
    })
    expect(items.map(item => item.id)).toEqual([after])
  },
  30_000,
)
