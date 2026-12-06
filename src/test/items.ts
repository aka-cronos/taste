import type { DatabaseSync } from 'node:sqlite'
import { vi } from 'vitest'
import type {
  ItemOrigin,
  ItemStatus,
  ItemType,
  OwnerItem,
} from '@/lib/items/model'
import { normalizeTagName } from '@/lib/items/model'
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

export interface RowFixture {
  contentHash?: string | null
  createdAt?: number
  creditAuthor?: string | null
  creditUrl?: string | null
  description?: string
  id: string
  imageHeight?: number | null
  imageKey?: string | null
  imageWidth?: number | null
  note?: string | null
  origin?: ItemOrigin
  publishedAt?: number | null
  sourceUrl?: string | null
  status?: ItemStatus
  tags?: string[]
  title?: string | null
  type?: ItemType
}

/** Inserts an item and its tags straight into the database. */
export function insertItem(sqlite: DatabaseSync, item: RowFixture) {
  const status = item.status ?? 'published'
  const createdAt = item.createdAt ?? 1_700_000_000_000
  const type = item.type ?? 'note'
  const defaultPublishedAt = status === 'published' ? createdAt : null
  sqlite
    .prepare(
      `INSERT INTO items (
        id, type, title, description, note, source_url, credit_author,
        credit_url, origin, status, content_hash, image_key, image_width,
        image_height, created_at, updated_at, published_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      item.id,
      type,
      item.title ?? null,
      item.description ?? '',
      item.note ?? null,
      item.sourceUrl ?? null,
      item.creditAuthor ?? null,
      item.creditUrl ?? null,
      item.origin ?? 'manual',
      status,
      item.contentHash ?? null,
      item.imageKey ?? (type === 'image' ? `items/${item.id}.png` : null),
      item.imageWidth ?? null,
      item.imageHeight ?? null,
      createdAt,
      createdAt,
      item.publishedAt === undefined ? defaultPublishedAt : item.publishedAt,
    )
  for (const name of item.tags ?? []) {
    tagItem(sqlite, item.id, name)
  }
}

/** Tags are stored as their normalized name, as production stores them. */
export function tagItem(sqlite: DatabaseSync, itemId: string, name: string) {
  const tag = normalizeTagName(name)
  sqlite
    .prepare(
      'INSERT INTO tags (name, normalized_name) VALUES (?, ?) ON CONFLICT DO NOTHING',
    )
    .run(tag, tag)
  sqlite
    .prepare(
      `INSERT INTO item_tags (item_id, tag_id)
       SELECT ?, id FROM tags WHERE normalized_name = ?`,
    )
    .run(itemId, tag)
}
