import '@tanstack/react-start/server-only'
import type {
  CollectionDetail,
  CollectionFields,
  CollectionSort,
  CollectionSummary,
  ItemCollection,
  MembershipChange,
} from '@/lib/collections/model'
import { DEFAULT_COLLECTION_SORT } from '@/lib/collections/model'
import type { OwnerItem } from '@/lib/items/model'
import type { ItemListInput, ItemOrder, MediaRow, Page } from '@/lib/items/read'
import {
  isImageSql,
  listItems,
  mediaColumns,
  toGalleryImage,
  toOwnerItem,
} from '@/lib/items/read'

/**
 * The Collection store: every read and write of collections and their
 * memberships in D1. It never changes an item, its tags or its status.
 * Memberships of a deleted item go with it, through the foreign key.
 *
 * Collections are private, so only owner-only code may call it.
 */

const MEMBERS = 'JOIN collection_items ci ON ci.item_id = i.id'

const LATIN_ACCENTS = {
  a: 'àáâäãå',
  c: 'ç',
  e: 'èéêë',
  i: 'ìíîï',
  n: 'ñ',
  o: 'òóôöõ',
  u: 'ùúûü',
}

/** SQL for `text` without case or accents; SQLite folds only ASCII case. */
function folded(text: string) {
  let sql = `lower(${text})`
  for (const [plain, accented] of Object.entries(LATIN_ACCENTS)) {
    for (const letter of accented + accented.toUpperCase()) {
      sql = `replace(${sql}, '${letter}', '${plain}')`
    }
  }
  return sql
}

const TITLE = "trim(coalesce(i.title, ''))"

/** Sorts by title; the prefix keeps untitled items last in both directions. */
function byTitle(direction: ItemOrder['direction']): ItemOrder {
  const [titled, untitled] = direction === 'ASC' ? [0, 1] : [1, 0]
  return {
    direction,
    join: MEMBERS,
    key: `(CASE ${TITLE} WHEN '' THEN '${untitled}' ELSE '${titled}' || ${folded(TITLE)} END)`,
    keyType: 'text',
  }
}

const NEWEST: ItemOrder = {
  direction: 'DESC',
  id: 'ci.item_id',
  join: MEMBERS,
  key: 'ci.added_at',
  keyType: 'number',
}
const ORDERS: Record<CollectionSort, ItemOrder> = {
  newest: NEWEST,
  oldest: { ...NEWEST, direction: 'ASC' },
  'title-asc': byTitle('ASC'),
  'title-desc': byTitle('DESC'),
}

const BY_NAME = `ORDER BY ${folded('c.name')}, c.id`

type SummaryRow = Omit<CollectionSummary, 'cover'> &
  Omit<MediaRow, 'file_key'> & { file_key: string | null }

interface TagRow {
  name: string
}

const SELECT_SUMMARY = `SELECT c.id, c.name, c.description,
  (SELECT count(*) FROM collection_items WHERE collection_id = c.id) AS count,
  ${mediaColumns('cover')}
  FROM collections c LEFT JOIN item_media cover ON cover.file_key = (
    SELECT m.file_key FROM item_media m
    JOIN collection_items ci ON ci.item_id = m.item_id
    WHERE ci.collection_id = c.id AND ${isImageSql('m')}
    ORDER BY ci.added_at DESC, ci.item_id DESC, m.position LIMIT 1
  )`

function toSummary(row: SummaryRow): CollectionSummary {
  const { file_key: key } = row
  return {
    count: row.count,
    cover: key ? toGalleryImage({ ...row, file_key: key }) : null,
    description: row.description,
    id: row.id,
    name: row.name,
  }
}

export type CollectionItemsInput = ItemListInput & { sort?: CollectionSort }

/** Reads and writes of the owner's collections. */
export function ownerCollections(db: D1Database) {
  return {
    /** Every collection, by name. */
    async list(): Promise<CollectionSummary[]> {
      const { results } = await db
        .prepare(`${SELECT_SUMMARY} ${BY_NAME}`)
        .all<SummaryRow>()
      return results.map(toSummary)
    },

    async get(id: string): Promise<CollectionDetail | null> {
      const [summary, tags] = await db.batch<SummaryRow | TagRow>([
        db.prepare(`${SELECT_SUMMARY} WHERE c.id = ?`).bind(id),
        db
          .prepare(`SELECT DISTINCT t.normalized_name AS name
            FROM collection_items ci
            JOIN item_tags it ON it.item_id = ci.item_id
            JOIN tags t ON t.id = it.tag_id
            WHERE ci.collection_id = ? ORDER BY t.normalized_name`)
          .bind(id),
      ])
      const row = summary?.results[0]
      return row && 'id' in row
        ? {
            ...toSummary(row),
            tags: (tags?.results ?? []).map(tag => tag.name),
          }
        : null
    },

    async create({ description, name }: CollectionFields) {
      const id = crypto.randomUUID()
      await db
        .prepare(`INSERT INTO collections (id, name, description, created_at)
          VALUES (?, ?, ?, ?)`)
        .bind(id, name, description, Date.now())
        .run()
      return { id }
    },

    /** Returns false when the collection does not exist. */
    async update(
      id: string,
      { description, name }: CollectionFields,
    ): Promise<boolean> {
      const { results } = await db
        .prepare(`UPDATE collections SET name = ?, description = ?
          WHERE id = ? RETURNING id`)
        .bind(name, description, id)
        .all()
      return results.length > 0
    },

    /** Deletes a collection and its memberships; its items stay. */
    async remove(id: string): Promise<boolean> {
      const { results } = await db
        .prepare('DELETE FROM collections WHERE id = ? RETURNING id')
        .bind(id)
        .all()
      return results.length > 0
    },

    /** A collection's items in any status, one page at a time. */
    async items(
      id: string,
      { sort = DEFAULT_COLLECTION_SORT, ...input }: CollectionItemsInput = {},
    ): Promise<Page<OwnerItem>> {
      const page = await listItems(
        db,
        [{ sql: 'ci.collection_id = ?', values: [id] }],
        ORDERS[sort],
        input,
      )
      return { ...page, items: page.items.map(toOwnerItem) }
    },

    /** Every collection, by name, and whether the item is in it. */
    async forItem(itemId: string): Promise<ItemCollection[]> {
      const { results } = await db
        .prepare(`SELECT c.id, c.name, EXISTS (
            SELECT 1 FROM collection_items
            WHERE collection_id = c.id AND item_id = ?
          ) AS member
          FROM collections c ${BY_NAME}`)
        .bind(itemId)
        .all<{ id: string; member: number; name: string }>()
      return results.map(row => ({ ...row, member: row.member === 1 }))
    },

    /**
     * Adds an item to a collection or removes it. Adding it again keeps the
     * time it was first added, and fails when either one no longer exists.
     */
    async setMembership({ collectionId, itemId, member }: MembershipChange) {
      await (member
        ? db
            .prepare(`INSERT INTO collection_items (collection_id, item_id, added_at)
              VALUES (?, ?, ?) ON CONFLICT DO NOTHING`)
            .bind(collectionId, itemId, Date.now())
        : db
            .prepare(`DELETE FROM collection_items
              WHERE collection_id = ? AND item_id = ?`)
            .bind(collectionId, itemId)
      ).run()
    },
  }
}
