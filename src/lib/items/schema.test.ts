// @vitest-environment node
import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import type { ItemOrigin } from '@/lib/items/model'
import { normalizeTagName } from '@/lib/items/model'
import { createTestD1 } from '@/test/d1'

const CHECK_FAILED = /CHECK/u
const UNIQUE_FAILED = /UNIQUE/u

let sqlite: ReturnType<typeof createTestD1>['sqlite']

interface RowFixture {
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
  /** Any text, to check that the schema rejects unknown ones. */
  status?: string
  tags?: string[]
  title?: string | null
  /** Any text, like the status. */
  type?: string
}

/**
 * Inserts a row straight into the database, bypassing the Item store, for
 * schema checks on rows production never writes (legacy data, bad values).
 */
function insertItem(database: DatabaseSync, item: RowFixture) {
  const status = item.status ?? 'published'
  const createdAt = item.createdAt ?? 1_700_000_000_000
  const type = item.type ?? 'note'
  const defaultPublishedAt = status === 'published' ? createdAt : null
  database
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
    tagItem(database, item.id, name)
  }
}

function tagItem(database: DatabaseSync, itemId: string, name: string) {
  const tag = normalizeTagName(name)
  database
    .prepare(
      'INSERT INTO tags (name, normalized_name) VALUES (?, ?) ON CONFLICT DO NOTHING',
    )
    .run(tag, tag)
  database
    .prepare(
      `INSERT INTO item_tags (item_id, tag_id)
       SELECT ?, id FROM tags WHERE normalized_name = ?`,
    )
    .run(itemId, tag)
}

beforeEach(() => {
  ;({ sqlite } = createTestD1())
})

function search(query: string) {
  return sqlite
    .prepare(
      'SELECT item_id FROM items_fts WHERE items_fts MATCH ? ORDER BY item_id',
    )
    .all(query)
    .map(row => row.item_id)
}

describe('items schema', () => {
  it('indexes title, description and note', () => {
    insertItem(sqlite, {
      description: 'Concrete housing block',
      id: 'a',
      note: 'Seen in Belgrade',
      title: 'Brutalist poster',
    })
    expect(search('brutalist')).toEqual(['a'])
    expect(search('concrete')).toEqual(['a'])
    expect(search('belgrade')).toEqual(['a'])
  })

  it('ignores diacritics', () => {
    insertItem(sqlite, { description: 'Café typography', id: 'a' })
    expect(search('cafe')).toEqual(['a'])
  })

  it('keeps the index in sync with item edits', () => {
    insertItem(sqlite, { description: 'warm palette', id: 'a' })
    sqlite.prepare("UPDATE items SET description = 'cold' WHERE id = 'a'").run()
    expect(search('warm')).toEqual([])
    expect(search('cold')).toEqual(['a'])
  })

  it('indexes tag names as tags are added, removed and renamed', () => {
    insertItem(sqlite, { id: 'a', tags: ['posters'] })
    insertItem(sqlite, { id: 'b' })
    tagItem(sqlite, 'b', 'posters')
    expect(search('tags:posters')).toEqual(['a', 'b'])

    sqlite.prepare("DELETE FROM item_tags WHERE item_id = 'a'").run()
    expect(search('tags:posters')).toEqual(['b'])

    sqlite
      .prepare("UPDATE tags SET name = 'print' WHERE name = 'posters'")
      .run()
    expect(search('tags:posters')).toEqual([])
    expect(search('tags:print')).toEqual(['b'])
  })

  it('removes a deleted item, its tag links and its index row', () => {
    insertItem(sqlite, { description: 'gone', id: 'a', tags: ['x'] })
    sqlite.prepare("DELETE FROM items WHERE id = 'a'").run()
    expect(search('gone')).toEqual([])
    expect(sqlite.prepare('SELECT count(*) AS n FROM item_tags').get()).toEqual(
      { n: 0 },
    )
  })

  it('keeps tags unique per normalized name', () => {
    insertItem(sqlite, { id: 'a', tags: ['Warm  Tones'] })
    insertItem(sqlite, { id: 'b', tags: [' warm tones'] })
    expect(sqlite.prepare('SELECT name FROM tags').all()).toEqual([
      { name: 'warm tones' },
    ])
    expect(() =>
      sqlite
        .prepare(
          "INSERT INTO tags (name, normalized_name) VALUES ('WARM TONES', 'warm tones')",
        )
        .run(),
    ).toThrow(UNIQUE_FAILED)
  })

  it('rejects unknown types and statuses, and published items without a date', () => {
    expect(() => insertItem(sqlite, { id: 'a', type: 'video' })).toThrow(
      CHECK_FAILED,
    )
    expect(() => insertItem(sqlite, { id: 'b', status: 'draft' })).toThrow(
      CHECK_FAILED,
    )
    expect(() => insertItem(sqlite, { id: 'c', publishedAt: null })).toThrow(
      CHECK_FAILED,
    )
  })

  it('clears legacy cover hashes without changing originals or stored files', () => {
    insertItem(sqlite, {
      contentHash: 'original-hash',
      id: 'image',
      type: 'image',
    })
    insertItem(sqlite, {
      contentHash: 'cover-hash',
      id: 'link',
      imageKey: 'items/cover.png',
      sourceUrl: 'https://example.com/page',
      tags: ['page'],
      type: 'link',
    })
    sqlite.exec(
      readFileSync(
        new URL(
          '../../../migrations/0002_original_image_hashes.sql',
          import.meta.url,
        ),
        'utf8',
      ),
    )
    expect(
      sqlite
        .prepare('SELECT content_hash FROM items WHERE id = ?')
        .get('image'),
    ).toEqual({ content_hash: 'original-hash' })
    expect(
      sqlite
        .prepare(
          'SELECT content_hash, image_key, source_url FROM items WHERE id = ?',
        )
        .get('link'),
    ).toEqual({
      content_hash: null,
      image_key: 'items/cover.png',
      source_url: 'https://example.com/page',
    })
    insertItem(sqlite, {
      contentHash: 'cover-hash',
      id: 'cover-original',
      type: 'image',
    })
    expect(search('tags:page')).toEqual(['link'])
  })

  it('requires a stored file for image items', () => {
    expect(() =>
      sqlite
        .prepare(
          `INSERT INTO items (id, type, origin, status, created_at, updated_at)
           VALUES ('a', 'image', 'manual', 'inbox', 1, 1)`,
        )
        .run(),
    ).toThrow(CHECK_FAILED)
  })
})
