import { vi } from 'vitest'
import type {
  ItemOrigin,
  ItemStatus,
  ItemType,
  OwnerItem,
} from '@/lib/items/model'
import type { NewItemImage, OwnerItems } from '@/lib/items/store'
import { ownerItems } from '@/lib/items/store'
import { createTestD1 } from '@/test/d1'

/** Just enough of R2 to store, list and delete objects. */
export function fakeBucket() {
  const objects = new Map<string, Uint8Array | ArrayBuffer>()
  return {
    delete: vi.fn((keys: string | string[]) => {
      for (const key of [keys].flat()) {
        objects.delete(key)
      }
      return Promise.resolve()
    }),
    objects,
    put: vi.fn((key: string, bytes: Uint8Array | ArrayBuffer) => {
      objects.set(key, bytes)
      return Promise.resolve({} as R2Object)
    }),
  }
}

/** An in-memory D1 database, a fake R2 bucket and the store over both. */
export function createTestStore() {
  const { db, sqlite } = createTestD1()
  const bucket = fakeBucket()
  return { bucket, db, sqlite, store: ownerItems({ bucket, db }) }
}

/** The bytes of a PNG; `seed` makes the bytes, and so their hash, unique. */
export function pngImage(seed = 0, size?: { height: number; width: number }) {
  return {
    bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, seed]),
    contentType: 'image/png',
    ...size,
  }
}

export interface ItemFixture {
  contentHash?: string | null
  /** When the item is saved (and published, for published items). */
  createdAt?: number
  creditAuthor?: string | null
  creditUrl?: string | null
  description?: string
  image?: NewItemImage
  note?: string | null
  origin?: ItemOrigin
  sourceUrl?: string | null
  status?: ItemStatus
  tags?: string[]
  title?: string | null
  type?: ItemType
}

let images = 0

/**
 * Saves an item through the store, as production does. Image items get a
 * stored image and an original image hash unless they are given.
 */
export async function addItem(
  store: OwnerItems,
  fixture: ItemFixture = {},
): Promise<OwnerItem> {
  const type = fixture.type ?? 'note'
  images += 1
  const now = vi.spyOn(Date, 'now')
  now.mockReturnValue(fixture.createdAt ?? 1_700_000_000_000)
  try {
    const { item } = await store.save({
      // Production hashes every original image.
      contentHash:
        fixture.contentHash ?? (type === 'image' ? `hash-${images}` : null),
      creditAuthor: fixture.creditAuthor ?? null,
      creditUrl: fixture.creditUrl ?? null,
      description: fixture.description ?? '',
      image: fixture.image ?? (type === 'image' ? pngImage(images) : undefined),
      note: fixture.note ?? null,
      origin: fixture.origin ?? 'manual',
      sourceUrl: fixture.sourceUrl ?? null,
      status: fixture.status ?? 'published',
      tags: fixture.tags ?? [],
      title: fixture.title ?? null,
      type,
    })
    return item
  } finally {
    now.mockRestore()
  }
}
