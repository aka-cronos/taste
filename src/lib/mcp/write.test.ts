// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { PublicFetcher } from '@/lib/items/fetch-url'
import { ownerItems } from '@/lib/items/store'
import {
  saveItemSchema,
  saveMcpItem,
  updateItemSchema,
  updateMcpItem,
} from '@/lib/mcp/write'
import { createTestD1 } from '@/test/d1'
import { addItem, fakeBucket, fakeImages } from '@/test/items'

const fakeFetch: PublicFetcher = vi.fn().mockResolvedValue({
  bytes: new TextEncoder().encode(
    '<html><head><title>Post</title><meta name="description" content="Fetched"></head></html>',
  ),
  contentType: 'text/html',
})

describe('MCP writes', () => {
  it('saves posts with supplied description and credit and rejects discarded sources', async () => {
    const { db } = createTestD1()
    const bucket = fakeBucket()
    const input = saveItemSchema.parse({
      creditAuthor: 'Artist',
      description: 'Agent description',
      sourceUrl: 'https://example.com/post',
      tags: ['POST'],
      type: 'link',
    })
    const saved = await saveMcpItem(
      { bucket, db, images: fakeImages() },
      input,
      fakeFetch,
    )
    expect(saved.item).toMatchObject({
      credit: { label: 'Artist' },
      description: 'Agent description',
      origin: 'agent',
      status: 'inbox',
      title: 'Post',
      type: 'link',
    })
    const store = ownerItems({ bucket, db })
    expect(await store.count('inbox')).toBe(1)
    await store.discard([saved.item.id])
    const [discarded] = (await store.discards()).entries
    expect(discarded).toBeDefined()
    const rejected = saveMcpItem(
      { bucket, db, images: fakeImages() },
      input,
      fakeFetch,
    )
    await expect(rejected).rejects.toThrow('Skip it')
    await expect(rejected).rejects.toThrow('title: Post')
    await expect(rejected).rejects.toThrow(
      'sourceUrl: https://example.com/post',
    )
    await expect(rejected).rejects.toThrow('sourceHost: example.com')
    await expect(rejected).rejects.toThrow(
      `discardedAt: ${new Date(discarded?.discardedAt ?? 0).toISOString()}`,
    )
    expect(await store.count('inbox')).toBe(0)
  })

  it('keeps published duplicates published and preserves metadata until explicitly edited', async () => {
    const { db } = createTestD1()
    const bucket = fakeBucket()
    const store = ownerItems({ bucket, db })
    const { id } = await addItem(store, {
      sourceUrl: 'https://example.com/post',
      tags: ['original'],
      title: 'Original',
      type: 'link',
    })
    const input = saveItemSchema.parse({
      description: 'New',
      sourceUrl: 'https://example.com/post',
      tags: ['new'],
      type: 'link',
    })
    const saved = await saveMcpItem(
      { bucket, db, images: fakeImages() },
      input,
      fakeFetch,
    )
    expect(saved).toMatchObject({
      duplicate: true,
      item: {
        id,
        origin: 'manual',
        status: 'published',
        tags: ['new', 'original'],
        title: 'Original',
      },
    })
    const updated = await updateMcpItem(
      store,
      updateItemSchema.parse({ id, note: 'Updated' }),
    )
    expect(updated).toMatchObject({
      note: 'Updated',
      origin: 'manual',
      status: 'published',
      tags: ['new', 'original'],
      title: 'Original',
    })
    expect(await store.count('inbox')).toBe(0)
  })

  it('keeps note citations separate from URL-based ingest identity', async () => {
    const { db } = createTestD1()
    const bucket = fakeBucket()
    const sourceUrl = 'https://example.com/post'
    const { id } = await addItem(ownerItems({ bucket, db }), {
      sourceUrl,
      tags: ['original'],
      type: 'link',
    })
    const note = {
      description: 'A note',
      note: 'My own observation',
      tags: ['note'],
      type: 'note' as const,
    }
    await expect(
      saveMcpItem(
        { bucket, db, images: fakeImages() },
        saveItemSchema.parse({ ...note, sourceUrl }),
        fakeFetch,
      ),
    ).rejects.toThrow('Use creditUrl')
    const saved = await saveMcpItem(
      { bucket, db, images: fakeImages() },
      saveItemSchema.parse({ ...note, creditUrl: sourceUrl }),
      fakeFetch,
    )
    expect(saved).toMatchObject({
      duplicate: false,
      item: {
        credit: { url: sourceUrl },
        note: 'My own observation',
        sourceUrl: null,
        type: 'note',
      },
    })
    const link = await saveMcpItem(
      { bucket, db, images: fakeImages() },
      saveItemSchema.parse({ description: 'Post', sourceUrl, type: 'link' }),
      fakeFetch,
    )
    expect(link).toMatchObject({
      duplicate: true,
      item: { id, tags: ['original'] },
    })
    const otherUrl = 'https://example.com/other'
    await saveMcpItem(
      { bucket, db, images: fakeImages() },
      saveItemSchema.parse({ ...note, creditUrl: otherUrl }),
      fakeFetch,
    )
    const otherLink = await saveMcpItem(
      { bucket, db, images: fakeImages() },
      saveItemSchema.parse({
        description: 'Other post',
        sourceUrl: otherUrl,
        type: 'link',
      }),
      fakeFetch,
    )
    expect(otherLink).toMatchObject({
      duplicate: false,
      item: { sourceUrl: otherUrl, type: 'link' },
    })
  })

  it('delegates image source exclusivity and bounds to the intake', async () => {
    const { db } = createTestD1()
    const bucket = fakeBucket()
    const base = { description: 'Reference', type: 'image' as const }
    for (const extra of [
      {},
      { imageBase64: 'AAAA' },
      { imageBase64: 'AAAA', imageUrl: 'https://example.com/x' },
      {
        imageBase64: 'A'.repeat(4 * Math.ceil((10 * 1024 * 1024) / 3) + 4),
        imageContentType: 'image/png' as const,
      },
      { creditUrl: 'javascript:alert(1)', imageUrl: 'https://example.com/x' },
    ]) {
      const parsed = saveItemSchema.parse({ ...base, ...extra })
      // biome-ignore lint/performance/noAwaitInLoops: check each invalid payload
      await expect(
        saveMcpItem({ bucket, db, images: fakeImages() }, parsed, fakeFetch),
      ).rejects.toThrow()
    }
  })

  it('surfaces unreachable image URL errors cleanly to agents', async () => {
    const { db } = createTestD1()
    const bucket = fakeBucket()
    const unreachableFetch: PublicFetcher = vi
      .fn()
      .mockRejectedValue(new Error('The URL could not be fetched (HTTP 404).'))
    await expect(
      saveMcpItem(
        { bucket, db, images: fakeImages() },
        saveItemSchema.parse({
          description: 'Missing poster',
          imageUrl: 'https://cdn.example.com/missing.png',
          type: 'image',
        }),
        unreachableFetch,
      ),
    ).rejects.toThrow('HTTP 404')
  })

  it('logs unexpected internal errors and returns a generic message to agents', async () => {
    const { db } = createTestD1()
    const bucket = fakeBucket()
    const brokenDb = {
      batch: vi.fn().mockRejectedValue(new Error('D1 internal table lock')),
      prepare: db.prepare.bind(db),
    } as unknown as D1Database
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    try {
      await expect(
        saveMcpItem(
          { bucket, db: brokenDb, images: fakeImages() },
          saveItemSchema.parse({
            description: 'A note',
            note: 'Hello',
            type: 'note',
          }),
          fakeFetch,
        ),
      ).rejects.toThrow('Could not save the item. Try again.')
      expect(errorSpy).toHaveBeenCalledOnce()
    } finally {
      errorSpy.mockRestore()
    }
  })
})
