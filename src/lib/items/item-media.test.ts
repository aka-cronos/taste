// @vitest-environment node
// Follows an item's media from the intake to deduplication, discard and
// deletion, over a real (in-memory) D1 database and a fake R2 bucket.
import { readdirSync, readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { FetchedResource, PublicFetcher } from '@/lib/items/fetch-url'
import { TooLargeError, UnsafeUrlError } from '@/lib/items/fetch-url'
import { intakeItem } from '@/lib/items/intake'
import {
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  MEDIA_ERROR,
} from '@/lib/items/intake-schema'
import { ownerItems, publicItems } from '@/lib/items/store'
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

const POST = 'https://x.com/a/1'
const cdn = (name: string) => `https://cdn.example.com/${name}`

let test: ReturnType<typeof createTestStore>
let files: Map<string, Error | FetchedResource>
let fetchUrl: ReturnType<typeof vi.fn<PublicFetcher>>
let images: ReturnType<typeof fakeImages>

beforeEach(() => {
  test = createTestStore()
  images = fakeImages()
  files = new Map<string, Error | FetchedResource>([
    [cdn('1.png'), pngImage(1)],
    [cdn('2.mp4'), mp4Clip({ seed: 2 })],
    [cdn('3.gif'), imageOf('image/gif')],
  ])
  fetchUrl = vi.fn<PublicFetcher>(url => {
    const file = files.get(url) ?? new Error('Not found (HTTP 404).')
    return file instanceof Error ? Promise.reject(file) : Promise.resolve(file)
  })
})

const intake = (request: object) =>
  intakeItem(
    { fetchUrl, storage: { bucket: test.bucket, db: test.db, images } },
    { by: 'agent', description: 'Post', type: 'image', ...request },
  )
const ALL = [
  { url: cdn('1.png') },
  { url: cdn('2.mp4') },
  { url: cdn('3.gif') },
]
const base64 = ({ bytes, contentType }: FetchedResource) => ({
  base64: Buffer.from(bytes).toString('base64'),
  contentType,
})
const keyOf = (url: string | undefined) => url?.replace('/media/', '') ?? ''
const expectNothingSaved = async () => {
  expect(await test.store.count()).toBe(0)
  expect(test.bucket.objects.size).toBe(0)
}

describe('saving several files', () => {
  it('stores each one in order with its type and size', async () => {
    images = fakeImages({ height: 20, width: 30 })
    const { item } = await intake({ media: ALL, sourceUrl: POST })
    expect(item.media).toMatchObject([
      { height: 20, kind: 'image', width: 30 },
      { height: 720, kind: 'video', originalBytes: 1000, width: 1280 },
      { height: 20, kind: 'image', width: 30 },
    ])
    expect(item.media[0]?.url).toBe(`/media/items/${item.id}`)
    const stored = item.media.map(({ url }) => keyOf(url))
    expect(new Set(stored).size).toBe(3)
    expect(stored.map(key => test.bucket.types.get(key))).toEqual([
      'image/png',
      'video/mp4',
      'image/gif',
    ])
    expect(test.bucket.objects.get(stored[1] ?? '')).toEqual(
      mp4Clip({ seed: 2 }).bytes,
    )
    await test.store.setStatus([item.id], 'published')
    const visitor = publicItems(test.db)
    expect((await visitor.get(item.id))?.media).toEqual(item.media)
    expect((await visitor.list()).items[0]?.media).toEqual(item.media)
    expect(await visitor.mediaVisibility(stored[1] ?? '')).toBe('public')
  })

  it('takes ten files and loads each only once the last one is stored', async () => {
    const media = Array.from({ length: 10 }, (_, n) => {
      files.set(cdn(`${n}`), pngImage(n))
      return { url: cdn(`${n}`) }
    })
    const load = fetchUrl.getMockImplementation()
    fetchUrl.mockImplementation((url, limit) => {
      expect(test.bucket.objects.size).toBe(fetchUrl.mock.calls.length - 1)
      return load ? load(url, limit) : Promise.reject(new Error('No file.'))
    })
    const { item } = await intake({ media, sourceUrl: POST })
    expect(item.media).toHaveLength(10)
    expect(fetchUrl).toHaveBeenCalledTimes(10)
  })

  it('gives every image lighter versions, and videos none', async () => {
    images = shrinkingImages()
    files.set(cdn('4.jpg'), imageOf('image/jpeg'))
    files.set(cdn('1.png'), imageOf('image/png'))
    const { item } = await intake({
      media: [
        { url: cdn('1.png') },
        { url: cdn('2.mp4') },
        { url: cdn('4.jpg') },
      ],
    })
    expect(item.media.map(file => 'previewUrl' in file)).toEqual([
      true,
      false,
      true,
    ])
    expect(images.transform).toHaveBeenCalledTimes(6)
    expect(await test.store.pendingImages({ limit: 10 })).toEqual([])
    expect(test.bucket.objects.size).toBe(7)
  })

  it('shows the first image where only a still fits', async () => {
    const { item } = await intake({ media: ALL.slice(1), sourceUrl: POST })
    expect(item.media[0]?.kind).toBe('video')
    expect(item.image?.url).toBe(item.media[1]?.url)
    const clip = await intake({
      media: [base64(mp4Clip({ seed: 9 }))],
      sourceUrl: 'https://x.com/a/2',
    })
    expect(clip.item).toMatchObject({ image: null, type: 'image' })
  })

  it('keeps a repeated file once', async () => {
    const { item } = await intake({
      media: [
        { url: cdn('1.png') },
        base64(pngImage(1)),
        { url: cdn('3.gif') },
      ],
    })
    expect(item.media).toHaveLength(2)
    expect(test.bucket.objects.size).toBe(2)
  })

  it('uses the first file’s URL as the source without another one', async () => {
    const { item } = await intake({ media: ALL })
    expect(item.sourceUrl).toBe(cdn('1.png'))
  })
})

describe('media on a link', () => {
  const page = {
    bytes: new TextEncoder().encode(
      `<title>Page</title><meta property="og:image" content="${cdn('1.png')}">`,
    ),
    contentType: 'text/html',
  }
  beforeEach(() => files.set(POST, page))

  it('replaces the page’s cover and keeps its title', async () => {
    const { item } = await intake({
      media: [{ url: cdn('3.gif') }, { url: cdn('2.mp4') }],
      sourceUrl: POST,
      type: 'link',
    })
    expect(item).toMatchObject({ title: 'Page', type: 'link' })
    expect(item.media.map(({ kind }) => kind)).toEqual(['image', 'video'])
    expect(fetchUrl).not.toHaveBeenCalledWith(cdn('1.png'), expect.anything())
  })

  it('is optional: without it, or with none, the page’s cover is used', async () => {
    const { item } = await intake({ media: [], sourceUrl: POST, type: 'link' })
    expect(item.media).toHaveLength(1)
    // The cover does not identify the link, so its file can still be saved.
    const image = await intake({ media: [{ url: cdn('1.png') }] })
    expect(image.duplicate).toBe(false)
    await test.store.discard([item.id])
    expect(
      await test.store.findDiscard({
        contentHashes: ['anything'],
        sourceUrl: null,
      }),
    ).toBeNull()
  })
})

describe('an invalid file fails the whole save', () => {
  it.each<[string, Error | FetchedResource, string]>([
    [
      'an unsupported type',
      { ...pngImage(5), contentType: 'image/svg+xml' },
      MEDIA_ERROR,
    ],
    ['a fake MP4', { ...pngImage(5), contentType: 'video/mp4' }, MEDIA_ERROR],
    [
      'an image over 10 MB',
      imageOf('image/png', MAX_IMAGE_BYTES + 1),
      MEDIA_ERROR,
    ],
    ['a file over 15 MB', new TooLargeError('Too large.'), MEDIA_ERROR],
    ['a missing file', new Error('Not found (HTTP 404).'), 'HTTP 404'],
    ['a private address', new UnsafeUrlError('Not public.'), 'Not public.'],
  ])('%s', async (_, file, message) => {
    files.set(cdn('bad'), file)
    const saving = intake({
      media: [...ALL, { url: cdn('bad') }],
      sourceUrl: POST,
      tags: ['new'],
    })
    await expect(saving).rejects.toThrow(message)
    await expect(saving).rejects.toMatchObject({
      field: 'media',
      message: expect.stringContaining('Media 4: '),
    })
    expect(test.bucket.put).toHaveBeenCalledTimes(3)
    expect(await test.store.tags()).toEqual([])
    await expectNothingSaved()
  })

  it('accepts files of exactly the limits', async () => {
    files.set(cdn('a'), imageOf('image/png', MAX_IMAGE_BYTES))
    files.set(cdn('b'), mp4Clip({ size: MAX_VIDEO_BYTES }))
    const { item } = await intake({
      media: [{ url: cdn('a') }, { url: cdn('b') }],
    })
    expect(item.media).toHaveLength(2)
  })

  it.each<[string, object, string]>([
    ['eleven files', { media: new Array(11).fill(ALL[0]) }, 'at most 10'],
    ['something else than a list', { media: 'x' }, 'as a list'],
    ['no source in an entry', { media: [{}] }, 'Media 1: Provide exactly one'],
    [
      'two sources in an entry',
      { media: [ALL[0], { ...base64(pngImage()), url: cdn('1.png') }] },
      'Media 2: Provide exactly one',
    ],
    [
      'broken base64',
      { media: [{ base64: '***', contentType: 'image/png' }] },
      'Media 1: Provide a valid base64 file.',
    ],
    [
      'a single image next to it',
      { image: { url: cdn('1.png') }, media: ALL },
      'not both',
    ],
    ['a note', { media: ALL, note: 'x', type: 'note' }, 'only supported'],
    ['a video as the single image', { image: base64(mp4Clip()) }, 'PNG, JPEG'],
  ])('%s, before any download', async (_, request, message) => {
    await expect(intake(request)).rejects.toThrow(message)
    expect(fetchUrl).not.toHaveBeenCalled()
    await expectNothingSaved()
  })

  it('a file R2 rejects', async () => {
    const put = test.bucket.put.getMockImplementation()
    test.bucket.put.mockImplementation((key, ...rest) =>
      test.bucket.objects.size === 2 || !put
        ? Promise.reject(new Error('R2'))
        : put(key, ...rest),
    )
    await expect(intake({ media: ALL, sourceUrl: POST })).rejects.toThrow('R2')
    await expectNothingSaved()
  })

  it('a database error', async () => {
    vi.spyOn(test.db, 'batch').mockRejectedValueOnce(new Error('D1'))
    await expect(intake({ media: ALL, sourceUrl: POST })).rejects.toThrow('D1')
    await expectNothingSaved()
  })
})

describe('duplicates and discards', () => {
  it('any file of an item, or its post, is a duplicate', async () => {
    const { item } = await intake({ media: ALL, sourceUrl: POST })
    files.set(cdn('new'), pngImage(50))
    const requests = [
      { media: [{ url: cdn('new') }], sourceUrl: POST },
      { media: [{ url: cdn('new') }, { url: cdn('2.mp4') }] },
      { image: base64(imageOf('image/gif')) },
    ]
    for (const [n, request] of requests.entries()) {
      // biome-ignore lint/performance/noAwaitInLoops: one save after another
      const again = await intake({ ...request, tags: [`tag-${n}`] })
      expect(again).toMatchObject({ duplicate: true, item: { id: item.id } })
    }
    const stored = await test.store.get(item.id)
    expect(stored?.media).toEqual(item.media)
    expect(stored?.tags).toEqual(['tag-0', 'tag-1', 'tag-2'])
    expect(test.bucket.objects.size).toBe(3)
  })

  it('discarding a post covers its URL and every file, in one entry', async () => {
    const { item } = await intake({ media: ALL, sourceUrl: POST })
    expect(await test.store.discard([item.id])).toBe(1)
    await expectNothingSaved()
    expect((await test.store.discards()).count).toBe(1)
    files.set(cdn('new'), pngImage(50))
    for (const request of [
      { media: [{ url: cdn('new') }], sourceUrl: POST },
      ...ALL.map(file => ({ media: [{ url: cdn('new') }, file] })),
      { image: base64(imageOf('image/gif')) },
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: one save after another
      await expect(intake(request)).rejects.toMatchObject({
        discard: { sourceUrl: POST },
        reason: 'discarded',
      })
    }
    await expectNothingSaved()
  })

  it('rejects atomically a post discarded while its files upload', async () => {
    const { item } = await intake({ media: ALL.slice(1), sourceUrl: POST })
    duringNextPut(test.bucket, () => test.store.discard([item.id]))
    // Only its last file was in the discarded post.
    await expect(
      ownerItems({ bucket: test.bucket, db: test.db }).save(
        {
          creditAuthor: null,
          creditUrl: null,
          description: '',
          media: [
            { ...pngImage(60), contentHash: 'new' },
            {
              ...imageOf('image/gif'),
              contentHash: await hashOf(imageOf('image/gif').bytes),
            },
          ],
          note: null,
          origin: 'agent',
          sourceUrl: null,
          status: 'inbox',
          tags: [],
          title: null,
          type: 'image',
        },
        'reject',
      ),
    ).resolves.toMatchObject({ discarded: { sourceUrl: POST } })
    await expectNothingSaved()
  })

  it('forgetting an entry, or the owner saving one file, frees all of them', async () => {
    const save = () => intake({ media: ALL, sourceUrl: POST })
    await test.store.discard([(await save()).item.id])
    const [entry] = (await test.store.discards()).entries
    await test.store.forget(entry?.id ?? 0)
    const { duplicate, item } = await save()
    expect(duplicate).toBe(false)
    await test.store.discard([item.id])
    await intake({ by: 'owner', image: base64(imageOf('image/gif')) })
    expect((await test.store.discards()).count).toBe(0)
    expect(
      (await intake({ media: ALL.slice(0, 2), sourceUrl: POST })).duplicate,
    ).toBe(false)
  })
})

async function hashOf(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return Buffer.from(digest).toString('hex')
}

describe('deleting', () => {
  it('removes every file and lighter version, and nobody else’s', async () => {
    images = shrinkingImages()
    files.set(cdn('1.png'), imageOf('image/png'))
    files.set(cdn('4.jpg'), imageOf('image/jpeg'))
    const { item } = await intake({
      media: [...ALL, { url: cdn('4.jpg') }],
      sourceUrl: POST,
    })
    expect(test.bucket.objects.size).toBe(8)
    const kept = await addItem(test.store, { type: 'image' })
    expect(await test.store.remove([item.id])).toBe(1)
    expect([...test.bucket.objects.keys()]).toEqual([`items/${kept.id}`])
    expect(
      await publicItems(test.db).mediaVisibility(keyOf(item.media[1]?.url)),
    ).toBe('missing')
    expect((await intake({ media: ALL, sourceUrl: POST })).duplicate).toBe(
      false,
    )
  })

  it('stays within the files R2 deletes per call', async () => {
    const ids: string[] = []
    for (let n = 0; n < 101; n += 1) {
      const media = Array.from({ length: 10 }, (_, m) => ({
        ...pngImage(),
        contentHash: `${n}-${m}`,
      }))
      // biome-ignore lint/performance/noAwaitInLoops: sequential fixtures
      ids.push((await addItem(test.store, { media, type: 'image' })).id)
    }
    expect(await test.store.remove(ids)).toBe(101)
    expect(test.bucket.objects.size).toBe(0)
    expect(test.bucket.delete.mock.calls.map(([keys]) => keys.length)).toEqual([
      1000, 10,
    ])
  })
})

describe('the migration and the previous version', () => {
  const MIGRATIONS = new URL('../../../migrations/', import.meta.url)
  const migrate = (from: string, to: string) => {
    for (const file of readdirSync(MIGRATIONS).sort()) {
      if (file.endsWith('.sql') && file >= from && file < to) {
        test.sqlite.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'))
      }
    }
  }
  /** What the previous version runs to save an item with an image. */
  const insertOld = (id: string, type = 'image', hash: string | null = id) =>
    test.sqlite
      .prepare(`INSERT INTO items (id, type, source_url, origin, status,
        content_hash, image_key, image_width, image_height, original_bytes,
        created_at, updated_at) VALUES (?1, ?2, 'https://example.com/' || ?1,
        'agent', 'inbox', ?3, 'items/' || ?1, 400, 300, 9, 1, 1)`)
      .run(id, type, hash)
  const settleOld = (id: string) =>
    test.sqlite
      .prepare(`UPDATE items SET preview_key = image_key || '/p',
        display_key = image_key || '/d', variants_at = 5 WHERE id = ?`)
      .run(id)
  const settled = (id: string) => ({
    displayUrl: `/media/items/${id}/d`,
    height: 300,
    originalBytes: 9,
    previewUrl: `/media/items/${id}/p`,
    url: `/media/items/${id}`,
    width: 400,
  })

  it('makes the image of an existing item its only media', async () => {
    test.sqlite.exec('PRAGMA foreign_keys = OFF')
    const objects = test.sqlite
      .prepare(
        "SELECT name, type FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL AND name NOT LIKE 'items_fts_%' AND name NOT LIKE 'sqlite_%'",
      )
      .all()
    const schema = z.array(z.object({ name: z.string(), type: z.string() }))
    for (const { name, type } of schema.parse(objects)) {
      test.sqlite.exec(`DROP ${type} "${name}"`)
    }
    test.sqlite.exec('PRAGMA foreign_keys = ON')
    migrate('0001', '0006')
    insertOld('a')
    settleOld('a')
    insertOld('b', 'link', null)
    test.sqlite.exec(
      "INSERT INTO discards (content_hash, discarded_at) VALUES ('old', 1)",
    )
    migrate('0006', '9')
    const a = await test.store.get('a')
    expect(a?.image).toEqual(settled('a'))
    expect(a?.media).toEqual([{ ...settled('a'), kind: 'image' }])
    expect(await test.store.pendingImages({ limit: 10 })).toEqual([
      {
        itemId: 'a',
        key: 'items/a',
        needsPlaceholder: true,
        needsVariants: false,
      },
      {
        itemId: 'b',
        key: 'items/b',
        needsPlaceholder: true,
        needsVariants: true,
      },
    ])
    const find = (hash: string) => ({ contentHashes: [hash], sourceUrl: null })
    expect((await test.store.find(find('a')))?.id).toBe('a')
    expect(await test.store.findDiscard(find('old'))).not.toBeNull()
    expect(await test.store.remove(['a', 'b'])).toBe(2)
    expect(test.bucket.delete.mock.calls[0]?.[0]).toHaveLength(4)
  })

  it('keeps up with what the previous version writes afterwards', async () => {
    insertOld('a')
    expect(await test.store.pendingImages({ limit: 10 })).toHaveLength(1)
    settleOld('a')
    expect((await test.store.get('a'))?.media).toEqual([
      { ...settled('a'), kind: 'image' },
    ])
    expect(await test.store.pendingImages({ limit: 10 })).toMatchObject([
      { needsPlaceholder: true, needsVariants: false },
    ])
    test.sqlite.exec(`INSERT INTO discards (content_hash, discarded_at)
      SELECT content_hash, 1 FROM items; DELETE FROM items`)
    expect(
      await test.store.findDiscard({ contentHashes: ['a'], sourceUrl: null }),
    ).not.toBeNull()
  })

  it('leaves the previous version a cover it can read and delete', async () => {
    const { item } = await intake({ media: ALL, sourceUrl: POST })
    expect(
      test.sqlite
        .prepare('SELECT image_key, content_hash FROM items WHERE id = ?')
        .get(item.id),
    ).toEqual({
      content_hash: await hashOf(pngImage(1).bytes),
      image_key: `items/${item.id}`,
    })
    test.sqlite.prepare('DELETE FROM items WHERE id = ?').run(item.id)
    expect(
      test.sqlite.prepare('SELECT count(*) AS n FROM item_media').get(),
    ).toEqual({ n: 0 })
  })
})
