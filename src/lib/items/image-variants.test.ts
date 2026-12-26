// Follows an image's lighter variants from the intake to /media, deletion and
// the backfill, over a real (in-memory) D1 database, a fake R2 bucket and a
// fake Images binding.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { Images } from '@/lib/items/image-variants'
import { handleVariantBackfill } from '@/lib/items/image-variants-backfill'
import { intakeItem } from '@/lib/items/intake'
import { serveMedia } from '@/lib/items/media'
import { publicItems } from '@/lib/items/store'
import { migrationsAround } from '@/test/d1'
import {
  addItem,
  createTestStore,
  duringNextPut,
  fakeImages,
  imageOf,
  mp4Clip,
  pngImage,
  shrinkingImages,
} from '@/test/items'

const backfillSchema = z.object({
  failed: z.array(z.string()),
  next: z.string().nullable(),
  processed: z.number(),
})

let test: ReturnType<typeof createTestStore>
let images: ReturnType<typeof fakeImages>

beforeEach(() => {
  test = createTestStore()
  images = shrinkingImages()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => vi.restoreAllMocks())

const intake = (request: object, binding: Images = images) =>
  intakeItem(
    {
      fetchUrl: () => Promise.reject(new Error('No network.')),
      storage: { bucket: test.bucket, db: test.db, images: binding },
    },
    { by: 'owner', type: 'image', ...request },
  )

const keys = () => [...test.bucket.objects.keys()].sort()
/** The files an item's row points at: its original and both variants. */
const allKeys = (id: string) => {
  const row = test.sqlite
    .prepare(
      'SELECT file_key, display_key, preview_key FROM item_media WHERE item_id = ?',
    )
    .get(id)
  return Object.values(row ?? {})
    .map(key => {
      expect(key).toEqual(expect.stringContaining(`items/${id}`))
      return String(key)
    })
    .sort()
}
const variantUrl = (id: string, name: 'display' | 'preview') =>
  expect.stringMatching(new RegExp(`^/media/items/${id}/[\\w-]+/${name}$`, 'u'))
/** What `shrinkingImages` makes of any image at 16 px on its long edge. */
const PLACEHOLDER = `data:image/webp;base64,${btoa('webp 16x12 1.6')}`
const PLACEHOLDER_CALL = [
  { fit: 'scale-down', height: 16, width: 16 },
  { anim: false, format: 'image/webp', quality: 50 },
]
/** The binding, failing only for the output with this width. */
const failingAt = (width: number) => {
  const binding = shrinkingImages()
  const transform = binding.transform.getMockImplementation()
  binding.transform.mockImplementation((box, output) =>
    box.width === width || !transform
      ? Promise.reject(new Error('9422'))
      : transform(box, output),
  )
  return binding
}
const failingPlaceholders = () => failingAt(16)
/** The placeholder column of each file of an item, in order. */
const storedPlaceholders = (id: string) =>
  test.sqlite
    .prepare(
      'SELECT placeholder FROM item_media WHERE item_id = ? ORDER BY position',
    )
    .all(id)
    .map(row => row.placeholder)
const failing = () => {
  const binding = shrinkingImages()
  binding.transform.mockRejectedValue(new Error('9422'))
  return binding
}

/** R2 stores previews, after `beforePreview`, and rejects display versions. */
const failDisplayPut = (beforePreview?: () => Promise<unknown>) => {
  const put = test.bucket.put.getMockImplementation()
  test.bucket.put.mockImplementation(async (key, ...rest) => {
    if (key.endsWith('/display') || !put) {
      throw new Error('R2')
    }
    if (key.endsWith('/preview')) {
      await beforePreview?.()
    }
    return put(key, ...rest)
  })
}

/** D1 rejects the write that records variants, before or after it commits. */
const failVariantUpdate = ({ commits }: { commits: boolean }) => {
  const prepare = test.db.prepare.bind(test.db)
  vi.spyOn(test.db, 'prepare').mockImplementation(sql => {
    const statement = prepare(sql)
    if (sql.startsWith('UPDATE item_media SET preview_key')) {
      const bind = statement.bind.bind(statement)
      statement.bind = (...values) => {
        const bound = bind(...values)
        const all = bound.all.bind(bound)
        bound.all = async () => {
          if (commits) {
            await all()
          }
          throw new Error('D1')
        }
        return bound
      }
    }
    return statement
  })
}

describe('saving an image', () => {
  it.each(['image/png', 'image/jpeg', 'image/webp'] as const)(
    'stores the original %s with a preview and a display version',
    async type => {
      const image = imageOf(type)
      const { item } = await intake({ image })
      expect(item.image).toEqual({
        displayUrl: variantUrl(item.id, 'display'),
        height: 3000,
        originalBytes: 1000,
        placeholder: PLACEHOLDER,
        previewUrl: variantUrl(item.id, 'preview'),
        url: `/media/items/${item.id}`,
        width: 4000,
      })
      expect(keys()).toEqual(allKeys(item.id))
      expect(test.bucket.objects.get(`items/${item.id}`)).toEqual(image.bytes)
      const preview = item.image?.previewUrl?.replace('/media/', '') ?? ''
      expect(test.bucket.types.get(preview)).toBe('image/webp')
      expect(images.transform.mock.calls).toEqual([
        [
          { fit: 'scale-down', width: 600 },
          { anim: true, format: 'image/webp', quality: 80 },
        ],
        [
          { fit: 'scale-down', height: 2048, width: 2048 },
          { anim: true, format: 'image/webp', quality: 80 },
        ],
        PLACEHOLDER_CALL,
      ])
      expect((await publicItems(test.db).get(item.id))?.image).toEqual(
        item.image,
      )
    },
  )

  it('gives link covers and agent saves the same variants and placeholder', async () => {
    const page = '<title>T</title><meta property="og:image" content="/c.png">'
    const link = await intakeItem(
      {
        fetchUrl: url =>
          Promise.resolve(
            url.endsWith('.png')
              ? imageOf('image/png')
              : {
                  bytes: new TextEncoder().encode(page),
                  contentType: 'text/html',
                },
          ),
        storage: { bucket: test.bucket, db: test.db, images },
      },
      {
        by: 'agent',
        description: 'Post',
        sourceUrl: 'https://example.com/post',
        type: 'link',
      },
    )
    expect(link.item.status).toBe('inbox')
    expect(keys()).toEqual(allKeys(link.item.id))
    expect(storedPlaceholders(link.item.id)).toEqual([PLACEHOLDER])
  })

  it('keeps only the variants that are smaller than the original', async () => {
    images = fakeImages({
      height: 3000,
      outputBytes: width => (width === 600 ? 999 : 1000),
      width: 4000,
    })
    const { item } = await intake({ image: imageOf('image/png') })
    expect(item.image?.previewUrl).toBeDefined()
    expect(item.image).not.toHaveProperty('displayUrl')
    expect(keys()).toEqual([
      `items/${item.id}`,
      item.image?.previewUrl?.replace('/media/', ''),
    ])
  })

  it('stores a small image alone', async () => {
    images = fakeImages({ height: 20, width: 30 })
    const { item } = await intake({ image: imageOf('image/png') })
    expect(item.image).toEqual({
      height: 20,
      originalBytes: 1000,
      url: `/media/items/${item.id}`,
      width: 30,
    })
    expect(keys()).toEqual([`items/${item.id}`])
  })

  it('gives GIFs only a still placeholder, whatever the dimensions probe does', async () => {
    const measured = await intake({ image: imageOf('image/gif') })
    expect(measured.item.image).toMatchObject({
      height: 3000,
      placeholder: PLACEHOLDER,
      width: 4000,
    })
    images.info.mockRejectedValue(new Error('unsupported'))
    const unmeasured = await intake({ image: imageOf('image/gif', 1001) })
    expect(unmeasured.item.image).toMatchObject({ height: null, width: null })
    expect(images.transform.mock.calls).toEqual([
      PLACEHOLDER_CALL,
      PLACEHOLDER_CALL,
    ])
    expect(test.bucket.objects.size).toBe(2)
  })

  it.each(['image/png', 'image/gif'] as const)(
    'keeps what else it made of a %s when the placeholder fails',
    async type => {
      const { item } = await intake(
        { image: imageOf(type) },
        failingPlaceholders(),
      )
      expect(item.image).toMatchObject({ height: 3000, width: 4000 })
      expect(item.image).not.toHaveProperty('placeholder')
      expect(test.bucket.objects.size).toBe(type === 'image/gif' ? 1 : 3)
    },
  )

  it('gives every image of an item a placeholder, and clips none', async () => {
    const { item } = await intake({
      description: 'Three files',
      media: [
        imageOf('image/png'),
        mp4Clip(),
        imageOf('image/gif'),
        imageOf('image/jpeg'),
      ],
    })
    expect(storedPlaceholders(item.id)).toEqual([
      PLACEHOLDER,
      null,
      PLACEHOLDER,
      PLACEHOLDER,
    ])
  })

  it('sends the placeholder of the image views show, and no other', async () => {
    const { item } = await intake({
      description: 'Three files',
      media: [mp4Clip(), imageOf('image/png'), imageOf('image/jpeg')],
    })
    const reads = [
      item,
      await publicItems(test.db).get(item.id),
      (await publicItems(test.db).list()).items[0],
      (await test.store.list()).items[0],
    ]
    for (const read of reads) {
      expect(read?.image?.placeholder).toBe(PLACEHOLDER)
      expect(read?.media).toHaveLength(3)
      expect(JSON.stringify(read).split(PLACEHOLDER)).toHaveLength(2)
    }
  })

  it.each([
    ['preview', 600],
    ['display version', 2048],
  ])('keeps the placeholder when the %s fails', async (_, width) => {
    const { item } = await intake(
      { image: imageOf('image/png') },
      failingAt(width),
    )
    expect(item.image).toHaveProperty('placeholder', PLACEHOLDER)
    expect(item.image).not.toHaveProperty('previewUrl')
    expect(item.image).not.toHaveProperty('displayUrl')
    expect(keys()).toEqual([`items/${item.id}`])
  })

  it('stores the dimensions a rotated photo is shown with', async () => {
    images = fakeImages({
      encoded: { height: 3000, width: 4000 },
      height: 4000,
      outputBytes: () => 100,
      width: 3000,
    })
    const { item } = await intake({ image: imageOf('image/jpeg') })
    expect(item.image).toMatchObject({ height: 4000, width: 3000 })
  })

  it('saves the item without variants when the binding fails', async () => {
    const binding = failing()
    const { duplicate, item } = await intake(
      { image: imageOf('image/png') },
      binding,
    )
    expect(duplicate).toBe(false)
    expect(item.image).toMatchObject({ url: `/media/items/${item.id}` })
    expect(item.image).not.toHaveProperty('previewUrl')
    expect(keys()).toEqual([`items/${item.id}`])
  })

  it('saves the item when only its variants cannot be stored', async () => {
    failDisplayPut()
    const { item } = await intake({ image: imageOf('image/png') })
    expect(await test.store.get(item.id)).toEqual(item)
    expect(item.image).not.toHaveProperty('previewUrl')
    expect(keys()).toEqual([`items/${item.id}`])
  })

  it('transforms nothing for a duplicate', async () => {
    const image = imageOf('image/png')
    const [one, two] = await Promise.all([intake({ image }), intake({ image })])
    expect([one.duplicate, two.duplicate].sort()).toEqual([false, true])
    expect(images.transform).toHaveBeenCalledTimes(3)
    expect(keys()).toEqual(allKeys(one.item.id))
  })
})

describe('variant files', () => {
  const serve = (key: string, owner: boolean) =>
    serveMedia({
      bucket: test.bucket,
      db: test.db,
      isOwner: () => Promise.resolve(owner),
      key,
      request: new Request(`https://taste.test/media/${key}`),
    })

  it('are as private as their item', async () => {
    const { item } = await intake({
      by: 'agent',
      description: 'Found',
      image: imageOf('image/png'),
    })
    for (const key of allKeys(item.id)) {
      // biome-ignore lint/performance/noAwaitInLoops: one key at a time
      expect((await serve(key, false)).status).toBe(404)
      expect((await serve(key, true)).status).toBe(200)
    }
    await test.store.setStatus([item.id], 'published')
    for (const key of allKeys(item.id)) {
      // biome-ignore lint/performance/noAwaitInLoops: one key at a time
      expect((await serve(key, false)).status).toBe(200)
    }
  })

  it('are not served when the item has none', async () => {
    const { id } = await addItem(test.store, { type: 'image' })
    expect((await serve(`items/${id}/preview`, true)).status).toBe(404)
  })

  it.each(['remove', 'discard'] as const)(
    'go away when %s takes one or many items',
    async action => {
      const save = async (size: number) =>
        (
          await intake({
            by: 'agent',
            description: 'Found',
            image: imageOf('image/png', size),
          })
        ).item.id
      const [one, two, three, kept] = [
        await save(1001),
        await save(1002),
        await save(1003),
        await save(1004),
      ]
      expect(await test.store[action]([one])).toBe(1)
      expect(test.bucket.objects.size).toBe(9)
      expect(await test.store[action]([two, three])).toBe(2)
      expect(keys()).toEqual(allKeys(kept))
    },
  )
})

describe('the backfill', () => {
  const run = async (
    after?: string,
    isOwner = true,
    binding: Images = images,
    headers: HeadersInit = { origin: 'https://taste.test' },
  ) =>
    handleVariantBackfill({
      bucket: test.bucket,
      db: test.db,
      images: binding,
      isOwner: () => Promise.resolve(isOwner),
      request: new Request(
        `https://taste.test/api/image-variants${after ? `?after=${after}` : ''}`,
        { headers, method: 'POST' },
      ),
    })
  const pass = async (binding: Images = images) => {
    const failed: string[] = []
    let processed = 0
    let after: string | null | undefined
    do {
      // biome-ignore lint/performance/noAwaitInLoops: each batch starts where the last one ended
      const response = await run(after ?? undefined, true, binding)
      const result = backfillSchema.parse(await response.json())
      failed.push(...result.failed)
      processed += result.processed
      after = result.next
    } while (after)
    return { failed, processed }
  }

  it('is for the owner only', async () => {
    await addItem(test.store, { image: imageOf('image/png'), type: 'image' })
    expect((await run(undefined, false)).status).toBe(401)
    expect(images.info).not.toHaveBeenCalled()
  })

  it.each<[string, HeadersInit]>([
    ['another site', { origin: 'https://evil.example' }],
    ['a sibling subdomain', { origin: 'https://other.taste.test' }],
    ['another scheme', { origin: 'http://taste.test' }],
    ['another port', { origin: 'https://taste.test:8443' }],
    ['an opaque origin', { origin: 'null' }],
    ['no origin', {}],
  ])('refuses the owner from %s', async (_, headers) => {
    await addItem(test.store, { image: imageOf('image/png'), type: 'image' })
    const response = await run(undefined, true, images, headers)
    expect(response.status).toBe(403)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(images.info).not.toHaveBeenCalled()
  })

  it('serves the owner from the same origin', async () => {
    await addItem(test.store, { image: imageOf('image/png'), type: 'image' })
    const response = await run()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      failed: [],
      next: null,
      processed: 1,
    })
  })

  it('gives saved images their variants once, over several batches', async () => {
    const saved: string[] = []
    for (let n = 0; n < 12; n += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: items are added in order
      const { id } = await addItem(test.store, {
        image: imageOf('image/png'),
        type: 'image',
      })
      saved.push(id)
    }
    const gif = await addItem(test.store, {
      image: imageOf('image/gif'),
      type: 'image',
    })
    await addItem(test.store)
    expect(await pass()).toEqual({ failed: [], processed: 13 })
    expect(keys()).toEqual(
      [...saved.flatMap(allKeys), `items/${gif.id}`].sort(),
    )
    expect((await test.store.get(saved[0] ?? ''))?.image).toMatchObject({
      displayUrl: expect.any(String),
      height: 3000,
      previewUrl: expect.any(String),
      width: 4000,
    })
    expect(images.transform).toHaveBeenCalledTimes(37)

    expect(await pass()).toEqual({ failed: [], processed: 0 })
    expect(images.transform).toHaveBeenCalledTimes(37)
  })

  it('fills in the original size of images saved before it was stored', async () => {
    const { id } = await addItem(test.store, {
      image: imageOf('image/png'),
      type: 'image',
    })
    test.sqlite.exec('UPDATE item_media SET original_bytes = NULL')
    await pass()
    expect((await test.store.get(id))?.image?.originalBytes).toBe(1000)
  })

  it('gives images settled before placeholders existed only that', async () => {
    const { item } = await intake({ image: imageOf('image/png') })
    const clip = await addItem(test.store, {
      media: [{ ...mp4Clip(), contentHash: 'clip' }],
      type: 'image',
    })
    const files = keys()
    test.sqlite.exec(
      'UPDATE item_media SET placeholder = NULL, placeholder_at = NULL',
    )
    images.transform.mockClear()
    expect(await pass()).toEqual({ failed: [], processed: 1 })
    expect(images.transform.mock.calls).toEqual([PLACEHOLDER_CALL])
    expect(await test.store.get(item.id)).toEqual(item)
    expect(keys()).toEqual(files)
    expect((await test.store.get(clip.id))?.media).toHaveLength(1)
    expect(await pass()).toEqual({ failed: [], processed: 0 })
  })

  it('retries only the placeholder when only that failed', async () => {
    const { item } = await intake(
      { image: imageOf('image/png') },
      failingPlaceholders(),
    )
    expect(await pass(failingPlaceholders())).toEqual({
      failed: [item.id],
      processed: 0,
    })
    expect(await pass()).toEqual({ failed: [], processed: 1 })
    expect(images.transform.mock.calls).toEqual([PLACEHOLDER_CALL])
    expect((await test.store.get(item.id))?.image).toEqual({
      ...item.image,
      placeholder: PLACEHOLDER,
    })
  })

  it.each([
    ['preview', 600],
    ['display version', 2048],
  ])(
    'adds the placeholder when the %s fails, and retries only the variants',
    async (_, width) => {
      const { id } = await addItem(test.store, {
        image: imageOf('image/png'),
        type: 'image',
      })
      expect(await pass(failingAt(width))).toEqual({
        failed: [id],
        processed: 0,
      })
      expect(storedPlaceholders(id)).toEqual([PLACEHOLDER])

      expect(await pass()).toEqual({ failed: [], processed: 1 })
      expect(images.transform.mock.calls.map(([box]) => box.width)).toEqual([
        600, 2048,
      ])
      expect(keys()).toEqual(allKeys(id))
      expect(storedPlaceholders(id)).toEqual([PLACEHOLDER])
    },
  )

  describe('after the migration that shrinks previews', () => {
    /** An item settled by the previous version, and what it looked like. */
    const migrated = async () => {
      const { before, from } = migrationsAround('0009')
      test = createTestStore(before)
      const { item } = await intake({ image: imageOf('image/png') })
      const files = keys()
      test.sqlite.exec(from)
      images.transform.mockClear()
      return { files, item }
    }

    it('keeps the item as it was until its versions are remade once', async () => {
      const { files, item } = await migrated()
      expect(await test.store.get(item.id)).toEqual(item)

      expect(await pass()).toEqual({ failed: [], processed: 1 })
      expect(images.transform.mock.calls.map(([box]) => box.width)).toEqual([
        600, 2048,
      ])
      expect(keys()).toEqual(allKeys(item.id))
      expect(keys().filter(key => files.includes(key))).toEqual([
        `items/${item.id}`,
      ])
      expect((await test.store.get(item.id))?.image).toEqual({
        ...item.image,
        displayUrl: variantUrl(item.id, 'display'),
        previewUrl: variantUrl(item.id, 'preview'),
      })

      expect(await pass()).toEqual({ failed: [], processed: 0 })
    })

    it('leaves GIFs, clips and images without a preview settled', async () => {
      const { before, from } = migrationsAround('0009')
      test = createTestStore(before)
      await intake({ image: imageOf('image/gif') })
      await intake({ image: pngImage() }, fakeImages())
      await addItem(test.store, {
        media: [{ ...mp4Clip(), contentHash: 'clip' }],
        type: 'image',
      })
      test.sqlite.exec(from)
      expect(await pass()).toEqual({ failed: [], processed: 0 })
    })

    it.each<[string, () => Images]>([
      ['the binding fails', failing],
      [
        'R2 rejects a file',
        () => {
          failDisplayPut()
          return images
        },
      ],
      [
        'D1 rejects the write',
        () => {
          failVariantUpdate({ commits: false })
          return images
        },
      ],
    ])('keeps the old versions when %s', async (_, breakIt) => {
      const { files, item } = await migrated()
      expect(await pass(breakIt())).toEqual({ failed: [item.id], processed: 0 })
      expect(await test.store.get(item.id)).toEqual(item)
      expect(keys()).toEqual(files)
    })

    it('removes the old versions when D1 fails after recording the new', async () => {
      const { files, item } = await migrated()
      failVariantUpdate({ commits: true })
      await pass()
      expect(keys()).toEqual(allKeys(item.id))
      expect(keys()).not.toEqual(files)
    })

    it('leaves only the recorded versions when two runs overlap', async () => {
      const { files, item } = await migrated()
      await Promise.all([pass(), pass()])
      expect(allKeys(item.id)).toHaveLength(3)
      expect(keys()).toEqual(allKeys(item.id))
      expect(keys()).not.toEqual(files)
    })

    it('leaves no files behind when the item is deleted meanwhile', async () => {
      const { item } = await migrated()
      duringNextPut(test.bucket, () => test.store.remove([item.id]))
      await pass()
      expect(keys()).toEqual([])
    })
  })

  it('retries a GIF whose placeholder fails, keeping its size', async () => {
    const { id } = await addItem(test.store, {
      image: imageOf('image/gif'),
      type: 'image',
    })
    const failed = { failed: [id], processed: 0 }
    expect(await pass(failingPlaceholders())).toEqual(failed)
    expect(await pass(failingPlaceholders())).toEqual(failed)
    expect((await test.store.get(id))?.image).toMatchObject({ width: 4000 })
    expect(await pass()).toEqual({ failed: [], processed: 1 })
    expect(storedPlaceholders(id)).toEqual([PLACEHOLDER])
  })

  it('does not try an image that gains nothing again', async () => {
    images = fakeImages()
    await intake({ image: pngImage() })
    images.transform.mockClear()
    expect(await pass()).toEqual({ failed: [], processed: 0 })
    expect(images.transform).not.toHaveBeenCalled()
  })

  it('reports failures, goes on, and retries them on the next run', async () => {
    const broken = await intake({ image: imageOf('image/png') }, failing())
    const missing = await addItem(test.store, {
      image: imageOf('image/png', 1001),
      type: 'image',
    })
    test.bucket.objects.delete(`items/${missing.id}`)
    const result = await pass(failing())
    expect(result.processed).toBe(0)
    expect(result.failed.sort()).toEqual([broken.item.id, missing.id].sort())
    expect(await pass()).toEqual({ failed: [missing.id], processed: 1 })
    expect(keys()).toEqual(allKeys(broken.item.id))
  })

  it('leaves no variant files behind when D1 cannot record them', async () => {
    const { id } = await addItem(test.store, {
      image: imageOf('image/png'),
      type: 'image',
    })
    failVariantUpdate({ commits: false })
    expect(await pass()).toEqual({ failed: [id], processed: 0 })
    expect(keys()).toEqual([`items/${id}`])
  })

  it('keeps the variant files when D1 fails after recording them', async () => {
    const { id } = await addItem(test.store, {
      image: imageOf('image/png'),
      type: 'image',
    })
    failVariantUpdate({ commits: true })
    expect(await pass()).toEqual({ failed: [id], processed: 0 })
    expect((await test.store.get(id))?.image).toHaveProperty('previewUrl')
    expect(keys()).toEqual(allKeys(id))
  })

  it('leaves no files behind when the item is deleted and a variant fails', async () => {
    const { id } = await addItem(test.store, {
      image: imageOf('image/png'),
      type: 'image',
    })
    failDisplayPut(() => test.store.remove([id]))
    expect(await pass()).toEqual({ failed: [id], processed: 0 })
    expect(await test.store.get(id)).toBeNull()
    expect(keys()).toEqual([])
  })

  it('reports why the variants failed even when the cleanup fails too', async () => {
    const { id } = await addItem(test.store, {
      image: imageOf('image/png'),
      type: 'image',
    })
    failDisplayPut()
    test.bucket.delete.mockRejectedValue(new Error('R2 delete'))
    await expect(
      test.store.addVariants(`items/${id}`, {
        display: new Uint8Array(1),
        originalBytes: 1000,
        preview: new Uint8Array(1),
      }),
    ).rejects.toThrow(new Error('R2'))
  })

  describe('when two attempts give one item its variants', () => {
    const variants = () => ({
      display: new Uint8Array(2),
      originalBytes: 1000,
      preview: new Uint8Array(1),
    })
    const addImage = async () =>
      (
        await addItem(test.store, {
          image: imageOf('image/png'),
          type: 'image',
        })
      ).id

    it('a failed one never deletes the files the other recorded', async () => {
      const id = await addImage()
      const put = test.bucket.put.getMockImplementation()
      const remove = test.bucket.delete.getMockImplementation()
      failDisplayPut()
      // The other attempt records its files after the cleanup read the row.
      test.bucket.delete.mockImplementationOnce(async unused => {
        if (put) {
          test.bucket.put.mockImplementation(put)
        }
        await test.store.addVariants(`items/${id}`, variants())
        await remove?.(unused)
      })
      await expect(
        test.store.addVariants(`items/${id}`, variants()),
      ).rejects.toThrow('R2')
      expect(test.bucket.delete).toHaveBeenCalledTimes(1)
      expect(allKeys(id)).toHaveLength(3)
      expect(keys()).toEqual(allKeys(id))
    })

    it('the first one recorded stays and the other leaves no files', async () => {
      const id = await addImage()
      await Promise.all([
        test.store.addVariants(`items/${id}`, variants()),
        test.store.addVariants(`items/${id}`, variants()),
      ])
      expect((await test.store.get(id))?.image).toHaveProperty('previewUrl')
      expect(allKeys(id)).toHaveLength(3)
      expect(keys()).toEqual(allKeys(id))
    })
  })

  it('leaves no files behind when the item is deleted meanwhile', async () => {
    const { id } = await addItem(test.store, {
      image: imageOf('image/png'),
      type: 'image',
    })
    duringNextPut(test.bucket, () => test.store.remove([id]))
    await pass()
    expect(keys()).toEqual([])
  })
})
