import { resolve4, resolve6 } from 'node:dns/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addManualItem } from '@/lib/items/add'
import { IMAGE_ERROR } from '@/lib/items/intake-schema'
import { ownerItems } from '@/lib/items/store'
import { createTestD1 } from '@/test/d1'
import { fakeBucket, pngImage } from '@/test/items'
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

const networkFetch = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  storage.db = createTestD1().db
  storage.bucket = fakeBucket()
  ownerFromHeaders.mockResolvedValue({ email: 'owner@example.com' })
  vi.mocked(resolve4).mockReset().mockResolvedValue(['93.184.216.34'])
  vi.mocked(resolve6).mockReset().mockResolvedValue([])
  networkFetch.mockReset()
  vi.stubGlobal('fetch', networkFetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function formFor(fields: Record<string, string | File>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value)
  }
  return data
}

describe('addManualItem error handling', () => {
  it('rejects a note with a sourceUrl on the sourceUrl field, matching MCP', async () => {
    const result = await addManualItem({
      data: formFor({
        note: 'Observation',
        sourceUrl: 'https://example.com/post',
        type: 'note',
      }),
    })
    expect(result).toEqual({
      fieldErrors: {
        sourceUrl:
          'Notes cannot have a source URL. Use creditUrl to cite a source.',
      },
    })
  })

  it('returns an image field error when uploaded bytes fail signature validation', async () => {
    const spoofed = new File(['<html>not a png</html>'], 'fake.png', {
      type: 'image/png',
    })
    const result = await addManualItem({
      data: formFor({ image: spoofed, type: 'image' }),
    })
    expect(result).toEqual({
      fieldErrors: { image: IMAGE_ERROR },
    })
    expect(storage.bucket.objects.size).toBe(0)
  })

  it('surfaces unreachable URL errors as safe form errors', async () => {
    await expect(
      addManualItem({
        data: formFor({ sourceUrl: 'http://127.0.0.1/secret', type: 'link' }),
      }),
    ).rejects.toThrow('Use a public HTTP or HTTPS URL.')
  })

  it('logs unexpected internal errors and returns a generic message', async () => {
    vi.spyOn(storage.db, 'batch').mockRejectedValue(
      new Error('SQLITE_CORRUPT: disk I/O'),
    )
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    try {
      await expect(
        addManualItem({
          data: formFor({ note: 'A valid note', type: 'note' }),
        }),
      ).rejects.toThrow('Could not save the item. Try again.')
      expect(errorSpy).toHaveBeenCalledOnce()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('publishes notes, images and URL-only links and deduplicates uploads', async () => {
    const note = await addManualItem({
      data: formFor({
        description: 'Warm palette',
        note: 'Strong typography',
        tags: ' Poster , POSTER, warm ',
        type: 'note',
      }),
    })
    expect(note).toMatchObject({
      duplicate: false,
      item: {
        description: 'Warm palette',
        note: 'Strong typography',
        origin: 'manual',
        status: 'published',
        tags: ['poster', 'warm'],
        type: 'note',
      },
    })

    const file = new File([pngImage(3).bytes], 'poster.png', {
      type: 'image/png',
    })
    const img = await addManualItem({
      data: formFor({ image: file, tags: 'print', type: 'image' }),
    })
    expect(img).toMatchObject({
      duplicate: false,
      item: { origin: 'manual', status: 'published', tags: ['print'] },
    })
    const dup = await addManualItem({
      data: formFor({ image: file, tags: 'editorial', type: 'image' }),
    })
    expect(dup).toMatchObject({
      duplicate: true,
      item: { tags: ['editorial', 'print'] },
    })
    expect(storage.bucket.objects.size).toBe(1)

    networkFetch.mockResolvedValueOnce(
      new Response('Not found', { status: 404 }),
    )
    const link = await addManualItem({
      data: formFor({
        description: 'Manual note',
        sourceUrl: 'https://example.com/missing',
        type: 'link',
      }),
    })
    expect(link).toMatchObject({
      duplicate: false,
      item: {
        description: 'Manual note',
        image: null,
        sourceUrl: 'https://example.com/missing',
        status: 'published',
        title: null,
        type: 'link',
      },
    })
  })

  it.each([
    [{ note: '   ', type: 'note' }, { note: 'Write a note first.' }],
    [{ sourceUrl: '', type: 'link' }, { sourceUrl: 'Paste a URL first.' }],
    [
      { sourceUrl: 'javascript:alert(1)', type: 'link' },
      { sourceUrl: 'Invalid URL.' },
    ],
    [{ type: 'image' }, { image: 'Choose an image first.' }],
    [
      {
        image: new File(['hello'], 'notes.txt', { type: 'text/plain' }),
        type: 'image',
      },
      { image: IMAGE_ERROR },
    ],
    [
      {
        note: 'ok',
        tags: Array.from({ length: 51 }, (_, i) => `t${i}`).join(','),
        type: 'note',
      },
      { tags: 'Use up to 50 tags, each at most 100 characters.' },
    ],
  ])(
    'returns fieldErrors for invalid form input %o',
    async (fields, fieldErrors) => {
      expect(await addManualItem({ data: formFor(fields) })).toEqual({
        fieldErrors,
      })
      expect(storage.bucket.objects.size).toBe(0)
      expect(
        await ownerItems({ bucket: storage.bucket, db: storage.db }).count(),
      ).toBe(0)
    },
  )

  it('rejects non-FormData payloads before touching storage', async () => {
    await expect(
      callUnchecked(addManualItem, 'not-form-data'),
    ).rejects.toThrow()
    expect(storage.bucket.objects.size).toBe(0)
  })
})
