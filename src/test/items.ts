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
  const types = new Map<string, string | undefined>()
  return {
    delete: vi.fn((keys: string | string[]) => {
      for (const key of [keys].flat()) {
        objects.delete(key)
      }
      return Promise.resolve()
    }),
    get: vi.fn((key: string) => {
      const bytes = objects.get(key)
      return Promise.resolve(
        bytes
          ? ({
              arrayBuffer: () =>
                new Response(new Uint8Array(bytes)).arrayBuffer(),
              httpMetadata: { contentType: types.get(key) },
            } as R2ObjectBody)
          : null,
      )
    }),
    objects,
    put: vi.fn(
      (
        key: string,
        bytes: Uint8Array | ArrayBuffer,
        options?: R2PutOptions,
      ) => {
        objects.set(key, bytes)
        const metadata = options?.httpMetadata
        types.set(
          key,
          metadata instanceof Headers ? undefined : metadata?.contentType,
        )
        return Promise.resolve({} as R2Object)
      },
    ),
    types,
  }
}

const FAKE_WEBP = /^webp (?<width>\d+)x(?<height>\d+) (?<size>\d+)$/u

/**
 * The Images binding for images of one size. Each transform scales the size
 * down into the requested box and answers `outputBytes(width)` bytes, so a
 * test decides which variants shrink; by default none does. `info` reports
 * `encoded` when given, as it may for a JPEG that EXIF rotates.
 */
export function fakeImages({
  encoded,
  height = 10,
  outputBytes = () => Number.MAX_SAFE_INTEGER,
  width = 10,
}: {
  encoded?: { height: number; width: number }
  height?: number
  outputBytes?: (width: number) => number
  width?: number
} = {}) {
  const info = vi.fn(async (stream: ReadableStream<Uint8Array>) => {
    const text = await new Response(stream).text()
    const output = FAKE_WEBP.exec(text.trimEnd())?.groups
    return output
      ? {
          fileSize: Number(output.size),
          format: 'image/webp',
          height: Number(output.height),
          width: Number(output.width),
        }
      : {
          fileSize: text.length,
          format: 'image/png',
          ...(encoded ?? { height, width }),
        }
  })
  /** Called once per variant asked for, with its box and output options. */
  const transform = vi.fn(
    (box: ImageTransform, _output: ImageOutputOptions): Promise<Uint8Array> => {
      const scale = Math.min(
        1,
        (box.width ?? width) / width,
        (box.height ?? height) / height,
      )
      const w = Math.round(width * scale)
      const size = Math.min(outputBytes(w), 100_000)
      return Promise.resolve(
        new TextEncoder().encode(
          `webp ${w}x${Math.round(height * scale)} ${size}`.padEnd(size),
        ),
      )
    },
  )
  const input = vi.fn((stream: ReadableStream<Uint8Array>) => ({
    transform: (box: ImageTransform) => ({
      output: async (options: ImageOutputOptions) => {
        await new Response(stream).arrayBuffer()
        const bytes = await transform(box, options)
        return { response: () => new Response(new Uint8Array(bytes)) }
      },
    }),
  }))
  return {
    info,
    input: input as unknown as ImagesBinding['input'],
    transform,
  }
}

/** The binding for a 4000×3000 image whose variants are far smaller. */
export function shrinkingImages() {
  return fakeImages({ height: 3000, outputBytes: w => w / 10, width: 4000 })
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

/** An image of `size` bytes with the signature of its type. */
export function imageOf(
  contentType: 'image/gif' | 'image/jpeg' | 'image/png' | 'image/webp',
  size = 1000,
) {
  const signature = {
    'image/gif': new TextEncoder().encode('GIF89a'),
    'image/jpeg': [255, 216, 255],
    'image/png': [137, 80, 78, 71, 13, 10, 26, 10],
    'image/webp': new TextEncoder().encode('RIFFxxxxWEBP'),
  }[contentType]
  const bytes = new Uint8Array(size)
  bytes.set(signature)
  return { bytes, contentType }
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
