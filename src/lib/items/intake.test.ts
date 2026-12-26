// Tests the single Item intake module end-to-end with a fake PublicFetcher,
// fake R2 bucket and real in-memory SQLite D1 store — no vi.mock of any module.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FetchedResource, PublicFetcher } from '@/lib/items/fetch-url'
import { UnsafeUrlError } from '@/lib/items/fetch-url'
import { IntakeError, intakeItem } from '@/lib/items/intake'
import { IMAGE_ERROR, MEDIA_ERROR } from '@/lib/items/intake-schema'
import { ownerItems, publicItems } from '@/lib/items/store'
import { createTestD1 } from '@/test/d1'
import { duringNextPut, fakeBucket, fakeImages } from '@/test/items'

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1])
const JPEG = new Uint8Array([255, 216, 255, 224, 0, 16])
const GIF = new TextEncoder().encode('GIF89a')
const WEBP = new TextEncoder().encode('RIFFxxxxWEBP')
const PNG_BASE64 = Buffer.from(PNG).toString('base64')
const MEDIA_PATH = /^\/media\/items\//u

let db: D1Database
let bucket: ReturnType<typeof fakeBucket>
let images: ReturnType<typeof fakeImages>
let responses: Map<string, FetchedResource | Error>
let fetchUrl: ReturnType<typeof vi.fn<PublicFetcher>>

function htmlResource(html: string): FetchedResource {
  return {
    bytes: new TextEncoder().encode(html),
    contentType: 'text/html',
  }
}

beforeEach(() => {
  ;({ db } = createTestD1())
  bucket = fakeBucket()
  images = fakeImages()
  responses = new Map()
  fetchUrl = vi.fn<PublicFetcher>(url => {
    const entry = responses.get(url)
    if (!entry) {
      return Promise.reject(
        new Error('The URL could not be fetched (HTTP 404).'),
      )
    }
    if (entry instanceof Error) {
      return Promise.reject(entry)
    }
    return Promise.resolve(entry)
  })
})

const store = () => ownerItems({ bucket, db })
const save = (request: unknown) =>
  intakeItem({ fetchUrl, storage: { bucket, db, images } }, request)

describe('intakeItem', () => {
  it('parses real HTML link metadata, resolves relative cover art, and strips URL fragments', async () => {
    responses.set(
      'https://design.example.com/essay',
      htmlResource(`<!doctype html>
        <html>
          <head>
            <!-- <meta property="og:title" content="Ignored"> -->
            <title>Fallback &amp; title</title>
            <meta property="og:title" content="Grid &amp; Rhythm">
            <meta name="description" content="Editorial study &mdash; 1968">
            <meta property="og:image" content="/covers/grid.png">
          </head>
        </html>`),
    )
    responses.set('https://design.example.com/covers/grid.png', {
      bytes: PNG,
      contentType: 'image/png',
    })

    const saved = await save({
      by: 'owner',
      sourceUrl: 'https://design.example.com/essay#section-2',
      tags: [' Editorial ', 'EDITORIAL', 'grids'],
      type: 'link',
    })
    expect(saved.duplicate).toBe(false)
    expect(saved.item).toMatchObject({
      description: 'Editorial study — 1968',
      image: { url: expect.stringMatching(MEDIA_PATH) },
      origin: 'manual',
      sourceUrl: 'https://design.example.com/essay',
      status: 'published',
      tags: ['editorial', 'grids'],
      title: 'Grid & Rhythm',
      type: 'link',
    })
    expect(await publicItems(db).get(saved.item.id)).not.toBeNull()
    expect(bucket.objects.get(`items/${saved.item.id}`)).toEqual(PNG)

    // Saving the same URL with another fragment merges tags without re-fetching.
    const dup = await save({
      by: 'owner',
      sourceUrl: 'https://design.example.com/essay#footer',
      tags: ['print'],
      type: 'link',
    })
    expect(dup).toMatchObject({
      duplicate: true,
      item: { id: saved.item.id, tags: ['editorial', 'grids', 'print'] },
    })
    expect(fetchUrl).toHaveBeenCalledTimes(2)
  })

  it.each([['https://example.com/a.png'], [null], [['a.png']]])(
    'rejects %o where a file object belongs',
    async file => {
      await expect(
        save({ by: 'owner', image: file, type: 'image' }),
      ).rejects.toThrow(IMAGE_ERROR)
      await expect(
        save({ by: 'owner', media: [file], type: 'image' }),
      ).rejects.toThrow(MEDIA_ERROR)
      expect(fetchUrl).not.toHaveBeenCalled()
      expect(await store().count()).toBe(0)
    },
  )

  it.each([
    { contentType: 'image/png', url: 'https://example.com/a.png' },
    { base64: PNG_BASE64 },
  ])('rejects a file whose keys do not belong together: %o', async file => {
    await expect(
      save({ by: 'owner', image: file, type: 'image' }),
    ).rejects.toThrow('Provide exactly one image source')
    expect(fetchUrl).not.toHaveBeenCalled()
    expect(await store().count()).toBe(0)
  })

  it('omits invalid or unreachable link cover art while keeping parsed title and description', async () => {
    responses.set(
      'https://example.com/post',
      htmlResource(
        '<title>Poster Archive</title><meta name="description" content="Swiss print"><meta property="og:image" content="https://cdn.example.com/bad.svg">',
      ),
    )
    responses.set('https://cdn.example.com/bad.svg', {
      bytes: new TextEncoder().encode('<svg onload="alert(1)"/>'),
      contentType: 'image/svg+xml',
    })

    const saved = await save({
      by: 'owner',
      sourceUrl: 'https://example.com/post',
      type: 'link',
    })
    expect(saved.item).toMatchObject({
      description: 'Swiss print',
      image: null,
      title: 'Poster Archive',
      type: 'link',
    })
    expect(bucket.objects.size).toBe(0)
  })

  it('supports image URL, base64 and bytes sources and computes sourceUrl from image.url for both actors', async () => {
    responses.set('https://cdn.example.com/poster.jpg', {
      bytes: JPEG,
      contentType: 'image/jpeg',
    })

    // Owner saving an image URL without sourceUrl gets image.url as its sourceUrl.
    const fromUrl = await save({
      by: 'owner',
      image: { url: 'https://cdn.example.com/poster.jpg#top' },
      tags: ['poster'],
      type: 'image',
    })
    expect(fromUrl).toMatchObject({
      duplicate: false,
      item: {
        origin: 'manual',
        sourceUrl: 'https://cdn.example.com/poster.jpg',
        status: 'published',
        type: 'image',
      },
    })

    // Agent saving the same bytes via base64 deduplicates against the published image.
    const fromBase64Dup = await save({
      by: 'agent',
      description: 'Duplicate via base64',
      image: {
        base64: Buffer.from(JPEG).toString('base64'),
        contentType: 'image/jpeg',
      },
      tags: ['scanned'],
      type: 'image',
    })
    expect(fromBase64Dup).toMatchObject({
      duplicate: true,
      item: {
        id: fromUrl.item.id,
        origin: 'manual',
        status: 'published',
        tags: ['poster', 'scanned'],
      },
    })
    expect(bucket.objects.size).toBe(1)

    // GIF and WebP bytes sources pass magic-byte validation once.
    const gif = await save({
      by: 'owner',
      image: { bytes: GIF, contentType: 'image/gif' },
      type: 'image',
    })
    const webp = await save({
      by: 'owner',
      image: { bytes: WEBP, contentType: 'image/webp' },
      type: 'image',
    })
    expect(gif.item.type).toBe('image')
    expect(webp.item.type).toBe('image')
    expect(bucket.objects.size).toBe(3)
  })

  it('keeps distinct links with identical covers separate and distinct from original image items', async () => {
    const coverHtml =
      '<title>Page</title><meta property="og:image" content="https://cdn.example.com/shared.png">'
    responses.set('https://example.com/one', htmlResource(coverHtml))
    responses.set('https://example.com/two', htmlResource(coverHtml))
    responses.set('https://cdn.example.com/shared.png', {
      bytes: PNG,
      contentType: 'image/png',
    })

    const linkOne = await save({
      by: 'owner',
      sourceUrl: 'https://example.com/one',
      tags: ['one'],
      type: 'link',
    })
    const linkTwo = await save({
      by: 'owner',
      sourceUrl: 'https://example.com/two',
      tags: ['two'],
      type: 'link',
    })
    const originalImage = await save({
      by: 'owner',
      image: { bytes: PNG, contentType: 'image/png' },
      tags: ['original'],
      type: 'image',
    })

    expect(
      new Set([linkOne.item.id, linkTwo.item.id, originalImage.item.id]).size,
    ).toBe(3)
    expect(bucket.objects.size).toBe(3)
  })

  it('always lands agent saves in the inbox and rejects any request shape that tries to publish', async () => {
    responses.set('https://example.com/ref', htmlResource('<title>Ref</title>'))
    const note = await save({
      by: 'agent',
      description: 'Note summary',
      note: 'Observation',
      type: 'note',
    })
    const link = await save({
      by: 'agent',
      description: 'Link summary',
      sourceUrl: 'https://example.com/ref',
      type: 'link',
    })
    const image = await save({
      by: 'agent',
      description: 'Image summary',
      image: { base64: PNG_BASE64, contentType: 'image/png' },
      type: 'image',
    })
    for (const saved of [note, link, image]) {
      expect(saved.item.origin).toBe('agent')
      expect(saved.item.status).toBe('inbox')
      // biome-ignore lint/performance/noAwaitInLoops: verify each saved item stays private
      expect(await publicItems(db).get(saved.item.id)).toBeNull()
    }

    // No extra field or shape can make an agent publish.
    for (const attempt of [
      {
        by: 'agent',
        description: 'Try publish',
        note: 'x',
        status: 'published',
        type: 'note',
      },
      {
        by: 'agent',
        description: 'Try manual origin',
        note: 'x',
        origin: 'manual',
        type: 'note',
      },
      {
        by: 'published',
        description: 'Invalid actor',
        note: 'x',
        type: 'note',
      },
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: assert each invalid attempt
      await expect(save(attempt)).rejects.toMatchObject({
        reason: 'invalid',
      })
    }
    expect((await publicItems(db).list({})).items).toEqual([])
  })

  it('enforces validation rules identically for owner and agent, including note sourceUrl and image signatures', async () => {
    for (const by of ['owner', 'agent'] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: verify identical rejection for both actors
      await expect(
        save({
          by,
          description: 'A note',
          note: 'Body',
          sourceUrl: 'https://example.com/post',
          type: 'note',
        }),
      ).rejects.toMatchObject({
        field: 'sourceUrl',
        fieldErrors: {
          sourceUrl:
            'Notes cannot have a source URL. Use creditUrl to cite a source.',
        },
        reason: 'invalid',
      })
    }

    // Spoofed image bytes, active SVG, conflicting image sources, and agent missing description.
    const invalidCases: [unknown, string][] = [
      [
        {
          by: 'owner',
          image: {
            bytes: new TextEncoder().encode('<svg onload="alert(1)"/>'),
            contentType: 'image/svg+xml',
          },
          type: 'image',
        },
        'image',
      ],
      [
        {
          by: 'owner',
          image: {
            bytes: new TextEncoder().encode('<html>not png</html>'),
            contentType: 'image/png',
          },
          type: 'image',
        },
        'image',
      ],
      [
        {
          by: 'agent',
          description: 'Conflicting sources',
          image: {
            base64: PNG_BASE64,
            contentType: 'image/png',
            url: 'https://cdn.example.com/a.png',
          },
          type: 'image',
        },
        'image',
      ],
      [
        {
          by: 'agent',
          description: '   ',
          note: 'Missing agent description',
          type: 'note',
        },
        'description',
      ],
      [
        {
          by: 'owner',
          image: { bytes: PNG, contentType: 'image/png' },
          note: 'No image on note',
          type: 'note',
        },
        'image',
      ],
    ]
    for (const [payload, field] of invalidCases) {
      // biome-ignore lint/performance/noAwaitInLoops: assert each invalid payload
      await expect(save(payload)).rejects.toMatchObject({
        field,
        reason: 'invalid',
      })
    }

    // Remote URL serving non-image bytes fails image validation with IMAGE_ERROR.
    responses.set('https://cdn.example.com/fake.png', {
      bytes: new TextEncoder().encode('not a real png'),
      contentType: 'image/png',
    })
    await expect(
      save({
        by: 'agent',
        description: 'Spoofed remote PNG',
        image: { url: 'https://cdn.example.com/fake.png' },
        type: 'image',
      }),
    ).rejects.toMatchObject({
      field: 'image',
      message: IMAGE_ERROR,
      reason: 'invalid',
    })
    expect(bucket.objects.size).toBe(0)
    expect(await store().count()).toBe(0)
  })

  it('reports unsafe URLs and unfetchable image URLs as unreachable without writing storage', async () => {
    await expect(
      save({
        by: 'owner',
        sourceUrl: 'http://127.0.0.1/private',
        type: 'link',
      }),
    ).rejects.toMatchObject({
      field: 'sourceUrl',
      reason: 'unreachable',
    })

    responses.set(
      'https://rebind.example.com/page',
      new UnsafeUrlError('The URL must resolve to public addresses.'),
    )
    await expect(
      save({
        by: 'owner',
        sourceUrl: 'https://rebind.example.com/page',
        type: 'link',
      }),
    ).rejects.toMatchObject({
      field: 'sourceUrl',
      reason: 'unreachable',
    })

    await expect(
      save({
        by: 'agent',
        description: 'Missing remote image',
        image: { url: 'https://cdn.example.com/missing.png' },
        type: 'image',
      }),
    ).rejects.toMatchObject({
      field: 'image',
      message: expect.stringContaining('404'),
      reason: 'unreachable',
    })

    expect(bucket.objects.size).toBe(0)
    expect(await store().count()).toBe(0)
  })

  it('rejects discarded sources for agents before fetching and closes the upload-vs-discard race', async () => {
    const initial = await save({
      by: 'agent',
      description: 'First save',
      image: { base64: PNG_BASE64, contentType: 'image/png' },
      sourceUrl: 'https://example.com/post',
      type: 'image',
    })
    await store().discard([initial.item.id])
    fetchUrl.mockClear()

    // Fast pre-check rejects discarded sourceUrl before touching network or R2.
    const byUrl = save({
      by: 'agent',
      description: 'Retry URL',
      sourceUrl: 'https://example.com/post#again',
      type: 'link',
    })
    await expect(byUrl).rejects.toBeInstanceOf(IntakeError)
    await expect(byUrl).rejects.toMatchObject({
      discard: { sourceUrl: 'https://example.com/post' },
      message: expect.stringContaining('Skip it'),
      reason: 'discarded',
    })
    expect(fetchUrl).not.toHaveBeenCalled()
    expect(bucket.objects.size).toBe(0)

    // Owner manual resave succeeds and removes the discard entry.
    const manual = await save({
      by: 'owner',
      image: { bytes: PNG, contentType: 'image/png' },
      type: 'image',
    })
    expect(manual.item.status).toBe('published')
    expect((await store().discards()).count).toBe(0)

    // PR #122 A7 race: owner discards an inbox item while a second agent save
    // is awaiting bucket.put (after pre-checks already passed).
    const inboxItem = await save({
      by: 'agent',
      description: 'Race candidate',
      image: {
        base64: Buffer.from(JPEG).toString('base64'),
        contentType: 'image/jpeg',
      },
      sourceUrl: 'https://example.com/race-post',
      type: 'image',
    })
    duringNextPut(bucket, () => store().discard([inboxItem.item.id]))

    await expect(
      save({
        by: 'agent',
        description: 'Concurrent agent save',
        image: {
          base64: Buffer.from(JPEG).toString('base64'),
          contentType: 'image/jpeg',
        },
        sourceUrl: 'https://example.com/race-post',
        tags: ['must-not-stick'],
        type: 'image',
      }),
    ).rejects.toMatchObject({
      discard: { sourceUrl: 'https://example.com/race-post' },
      reason: 'discarded',
    })

    expect(await store().count('inbox')).toBe(0)
    expect((await store().discards()).count).toBe(1)
    expect(await store().tags()).toEqual([])
    expect([...bucket.objects.keys()]).toEqual([`items/${manual.item.id}`])
  })
})
