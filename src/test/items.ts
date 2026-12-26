import { vi } from 'vitest'
import type {
  ItemOrigin,
  ItemStatus,
  ItemType,
  OwnerItem,
} from '@/lib/items/model'
import type { NewItemMedia, OwnerItems } from '@/lib/items/store'
import { ownerItems } from '@/lib/items/store'
import { createTestD1 } from '@/test/d1'

/** The ETag of an object in a `fakeBucket` until it is stored again. */
export const FAKE_ETAG = 'fake-etag'

/** When every object in a `fakeBucket` was stored. */
export const FAKE_UPLOADED = new Date('2026-01-02T00:00:00Z')

function fakeObject(
  key: string,
  bytes: Uint8Array | ArrayBuffer,
  contentType: string | undefined,
  version = 1,
): R2Object {
  const etag = version === 1 ? FAKE_ETAG : `${FAKE_ETAG}-${version}`
  return {
    checksums: { toJSON: () => ({}) },
    etag,
    httpEtag: `"${etag}"`,
    httpMetadata: { contentType },
    key,
    size: bytes.byteLength,
    storageClass: 'Standard',
    uploaded: FAKE_UPLOADED,
    version: String(version),
    writeHttpMetadata: headers => {
      if (contentType) {
        headers.set('content-type', contentType)
      }
    },
  }
}

function fakeObjectBody(
  object: R2Object,
  bytes: Uint8Array | ArrayBuffer,
): R2ObjectBody {
  const content = new Response(new Uint8Array(bytes))
  return {
    ...object,
    arrayBuffer: () => content.arrayBuffer(),
    blob: () => content.blob(),
    get body() {
      return content.body ?? new ReadableStream()
    },
    get bodyUsed() {
      return content.bodyUsed
    },
    bytes: async () => new Uint8Array(await content.arrayBuffer()),
    json: () => content.json(),
    text: () => content.text(),
    writeHttpMetadata: headers => object.writeHttpMetadata(headers),
  }
}

function partOf(bytes: Uint8Array | ArrayBuffer, range: R2GetOptions['range']) {
  if (!range) {
    return bytes
  }
  if (range instanceof Headers || 'suffix' in range) {
    throw new Error('The fake bucket reads ranges by offset and length only.')
  }
  const { length = bytes.byteLength, offset = 0 } = range
  return bytes.slice(offset, offset + length)
}

/**
 * Whether an object meets the conditional headers of a request. As in R2, an
 * ETag header makes the date header of its pair irrelevant.
 */
function meets(headers: Headers, { httpEtag, uploaded }: R2Object) {
  const match = headers.get('if-match')
  const noneMatch = headers.get('if-none-match')
  const unmodifiedSince = headers.get('if-unmodified-since')
  const modifiedSince = headers.get('if-modified-since')
  const current = match
    ? match === httpEtag
    : !unmodifiedSince || uploaded <= new Date(unmodifiedSince)
  const changed = noneMatch
    ? !noneMatch.split(', ').includes(httpEtag)
    : !modifiedSince || uploaded > new Date(modifiedSince)
  return current && changed
}

/**
 * Just enough of R2 to store, read and delete objects. Like R2, `get` leaves
 * the body out when the object does not meet the headers in `onlyIf`, and
 * reads only the `range` asked for, given as an offset and a length.
 */
export function fakeBucket() {
  const objects = new Map<string, Uint8Array | ArrayBuffer>()
  const types = new Map<string, string | undefined>()
  const versions = new Map<string, number>()
  function get(
    key: string,
    options: R2GetOptions & { onlyIf: Headers | R2Conditional },
  ): Promise<R2Object | R2ObjectBody | null>
  function get(
    key: string,
    options?: R2GetOptions,
  ): Promise<R2ObjectBody | null>
  function get(
    key: string,
    { onlyIf, range }: R2GetOptions = {},
  ): Promise<R2ObjectBody | null> | Promise<R2Object | null> {
    const bytes = objects.get(key)
    if (!bytes) {
      return Promise.resolve(null)
    }
    const object = fakeObject(key, bytes, types.get(key), versions.get(key))
    const skipped = onlyIf instanceof Headers && !meets(onlyIf, object)
    return Promise.resolve(
      skipped ? object : fakeObjectBody(object, partOf(bytes, range)),
    )
  }
  return {
    delete: vi.fn((keys: string | string[]) => {
      for (const key of [keys].flat()) {
        objects.delete(key)
      }
      return Promise.resolve()
    }),
    get,
    head: (key: string) => {
      const bytes = objects.get(key)
      return Promise.resolve(
        bytes
          ? fakeObject(key, bytes, types.get(key), versions.get(key))
          : null,
      )
    },
    objects,
    put: vi.fn(
      (
        key: string,
        bytes: Uint8Array | ArrayBuffer,
        options?: R2PutOptions,
      ) => {
        versions.set(key, objects.has(key) ? (versions.get(key) ?? 1) + 1 : 1)
        objects.set(key, bytes)
        const metadata = options?.httpMetadata
        types.set(
          key,
          metadata instanceof Headers ? undefined : metadata?.contentType,
        )
        return Promise.resolve(
          fakeObject(key, bytes, types.get(key), versions.get(key)),
        )
      },
    ),
    types,
  }
}

/** Runs `action` while the bucket's next `put` is under way, before it stores. */
export function duringNextPut(
  bucket: ReturnType<typeof fakeBucket>,
  action: () => Promise<unknown>,
) {
  const put = bucket.put.getMockImplementation()
  if (!put) {
    throw new Error('The bucket has no put to run.')
  }
  bucket.put.mockImplementationOnce(async (...args) => {
    await action()
    return put(...args)
  })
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
  /** The binding's handle on an image, with the last box it was given. */
  const handle = (
    stream: ReadableStream<Uint8Array>,
    box: ImageTransform = {},
  ): ImageTransformer => ({
    draw: () => {
      throw new Error('The fake Images binding does not draw.')
    },
    output: async options => {
      await new Response(stream).arrayBuffer()
      const bytes = new Uint8Array(await transform(box, options))
      return {
        contentType: () => options.format,
        image: () => new Blob([bytes]).stream(),
        response: () => new Response(bytes),
      }
    },
    transform: next => handle(stream, next),
  })
  const input = vi.fn((stream: ReadableStream<Uint8Array>) => handle(stream))
  return { info, input, transform }
}

/** The binding for a 4000×3000 image whose variants are far smaller. */
export function shrinkingImages() {
  return fakeImages({ height: 3000, outputBytes: w => w / 10, width: 4000 })
}

/** An in-memory D1 database, a fake R2 bucket and the store over both. */
export function createTestStore(schema?: string) {
  const { db, sqlite } = createTestD1(schema)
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

/** An MP4 box with its size in 32 bits; `size` overrides the real one. */
export function mp4Box(
  type: string,
  body: Uint8Array = new Uint8Array(),
  size?: number,
) {
  const bytes = new Uint8Array(8 + body.byteLength)
  new DataView(bytes.buffer).setUint32(0, size ?? bytes.byteLength)
  bytes.set(new TextEncoder().encode(type), 4)
  bytes.set(body, 8)
  return bytes
}

/** The payload of a `tkhd` box; version 1 has 64-bit times. */
export function trackHeader({
  height,
  turned = false,
  version = 0,
  width,
}: {
  height: number
  turned?: boolean
  version?: 0 | 1
  width: number
}) {
  const matrix = version === 1 ? 52 : 40
  const bytes = new Uint8Array(matrix + 44)
  const view = new DataView(bytes.buffer)
  view.setUint8(0, version)
  view.setInt32(matrix, turned ? 0 : 65_536)
  view.setInt32(matrix + 4, turned ? 65_536 : 0)
  view.setUint32(matrix + 36, width * 65_536)
  view.setUint32(matrix + 40, height * 65_536)
  return bytes
}

/**
 * An MP4 of `size` bytes: its `ftyp` box, a silent track header, a video track
 * header with the given dimensions, and filler. `seed` makes it unique.
 */
export function mp4Clip({
  height = 720,
  seed = 0,
  size = 1000,
  turned = false,
  width = 1280,
}: {
  height?: number
  seed?: number
  size?: number
  turned?: boolean
  width?: number
} = {}) {
  const track = (header: Uint8Array) => mp4Box('trak', mp4Box('tkhd', header))
  const start = Buffer.concat([
    mp4Box('ftyp', new TextEncoder().encode('isom\0\0\0\0')),
    mp4Box(
      'moov',
      Buffer.concat([
        track(trackHeader({ height: 0, turned, width: 0 })),
        track(trackHeader({ height, turned, width })),
      ]),
    ),
  ])
  const filler = new Uint8Array(size - start.byteLength - 8)
  filler[0] = seed
  return {
    bytes: new Uint8Array(Buffer.concat([start, mp4Box('mdat', filler)])),
    contentType: 'video/mp4',
  }
}

export interface ItemFixture {
  contentHash?: string | null
  /** When the item is saved (and published, for published items). */
  createdAt?: number
  creditAuthor?: string | null
  creditUrl?: string | null
  description?: string
  image?: Omit<NewItemMedia, 'contentHash'>
  /** All of the item's files, instead of `image` and `contentHash`. */
  media?: NewItemMedia[]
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
  const image =
    fixture.image ?? (type === 'image' ? pngImage(images) : undefined)
  // Production hashes every original image.
  const contentHash =
    fixture.contentHash ?? (type === 'image' ? `hash-${images}` : null)
  const now = vi.spyOn(Date, 'now')
  now.mockReturnValue(fixture.createdAt ?? 1_700_000_000_000)
  try {
    const { item } = await store.save({
      creditAuthor: fixture.creditAuthor ?? null,
      creditUrl: fixture.creditUrl ?? null,
      description: fixture.description ?? '',
      media: fixture.media ?? (image ? [{ ...image, contentHash }] : []),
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
