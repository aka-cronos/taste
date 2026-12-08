// @vitest-environment node
// Verifies how addManualItem translates intake failures into web form outcomes
// (per-field invalid errors, safe unreachable messages, and logged generic errors).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addManualItem } from '@/lib/items/add'
import { IMAGE_ERROR } from '@/lib/items/intake-schema'
import { createTestD1 } from '@/test/d1'
import { fakeBucket } from '@/test/items'
import { ownerFromHeaders, storage } from '@/test/server-env'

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
  vi.clearAllMocks()
  storage.db = createTestD1().db
  storage.bucket = fakeBucket()
  ownerFromHeaders.mockResolvedValue({ email: 'owner@example.com' })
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
    const realDb = storage.db
    storage.db = {
      batch: vi.fn().mockRejectedValue(new Error('SQLITE_CORRUPT: disk I/O')),
      prepare: realDb.prepare.bind(realDb),
    } as unknown as D1Database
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
})
