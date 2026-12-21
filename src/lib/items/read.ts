import type {
  GalleryImage,
  GalleryItem,
  ItemOrigin,
  ItemStatus,
  ItemType,
  OwnerItem,
} from '@/lib/items/model'
import { creditFor, mediaUrl, safeHttpUrl } from '@/lib/items/model'
import type { GalleryFilters } from '@/lib/items/search'
import { normalizeGalleryFilters } from '@/lib/items/search'

/**
 * How stores read items from D1: the columns, the gallery filters and the
 * pages. The Item store and the Collection store build their lists on it;
 * each decides which items its caller may reach.
 */

const DEFAULT_PAGE_SIZE = 48
const MAX_PAGE_SIZE = 100
export type ItemListInput = GalleryFilters & {
  cursor?: string
  limit?: number
}

export interface Page<T> {
  items: T[]
  nextCursor: string | null
}

export interface ItemRow {
  credit_author: string | null
  credit_url: string | null
  description: string
  id: string
  image_height: number | null
  image_key: string | null
  image_width: number | null
  note: string | null
  origin: ItemOrigin
  published_at: number
  /** What the list is ordered by, for its cursor. */
  sort_key: number | string
  source_url: string | null
  status: ItemStatus
  /** JSON array of tag names. */
  tags: string
  title: string | null
  type: ItemType
}

/** What a list is ordered by. Ties are broken by id, in the same direction. */
export interface ItemOrder {
  direction: 'ASC' | 'DESC'
  /** A join the key needs, over the item alias `i`. */
  join?: string
  /** SQL expression, never null. */
  key: string
  keyType: 'number' | 'text'
}

/** Newest first by when an item was published or, in the inbox, saved. */
export const BY_ACTIVITY: ItemOrder = {
  direction: 'DESC',
  key: 'coalesce(i.published_at, i.created_at)',
  keyType: 'number',
}

export function selectItems({ join = '', key }: ItemOrder = BY_ACTIVITY) {
  return `SELECT
    i.id, i.type, i.status, i.origin, i.title, i.description, i.note,
    i.source_url, i.credit_author, i.credit_url, i.image_key, i.image_width,
    i.image_height, coalesce(i.published_at, i.created_at) AS published_at,
    ${key} AS sort_key,
    (
      SELECT json_group_array(t.normalized_name)
      FROM item_tags it JOIN tags t ON t.id = it.tag_id
      WHERE it.item_id = i.id
    ) AS tags
  FROM items i ${join}`
}

export function toGalleryImage(
  row: Pick<ItemRow, 'image_height' | 'image_key' | 'image_width'>,
): GalleryImage | null {
  return row.image_key
    ? {
        height: row.image_height,
        url: mediaUrl(row.image_key),
        width: row.image_width,
      }
    : null
}

export function toGalleryItem(row: ItemRow): GalleryItem {
  return {
    credit: creditFor({
      creditAuthor: row.credit_author,
      creditUrl: row.credit_url,
      sourceUrl: row.source_url,
    }),
    description: row.description,
    id: row.id,
    image: toGalleryImage(row),
    note: row.note,
    publishedAt: row.published_at,
    sourceUrl: safeHttpUrl(row.source_url),
    tags: (JSON.parse(row.tags) as string[]).sort((a, b) => a.localeCompare(b)),
    title: row.title,
    type: row.type,
  }
}

export function toOwnerItem(row: ItemRow): OwnerItem {
  return {
    ...toGalleryItem(row),
    creditAuthor: row.credit_author,
    creditUrl: row.credit_url,
    origin: row.origin,
    status: row.status,
  }
}

export interface Condition {
  sql: string
  values: (string | number)[]
}

/** Predicates for the gallery filters, over the item alias `i`. */
function filterConditions(input: GalleryFilters): Condition[] {
  const { q, tags, type } = normalizeGalleryFilters(input)
  const conditions: Condition[] = []
  if (q) {
    // Treat input as words, never as FTS operators or column selectors.
    const words = q.match(/[\p{L}\p{N}\p{M}]+/gu) ?? []
    conditions.push(
      words.length
        ? {
            sql: 'i.id IN (SELECT item_id FROM items_fts WHERE items_fts MATCH ?)',
            values: [words.map(word => `"${word}"`).join(' AND ')],
          }
        : { sql: '0', values: [] },
    )
  }
  if (tags?.length) {
    // Every tag must be on the item.
    conditions.push({
      sql: `NOT EXISTS (
        SELECT 1 FROM json_each(?) wanted WHERE wanted.value NOT IN (
          SELECT t.normalized_name FROM item_tags it
          JOIN tags t ON t.id = it.tag_id WHERE it.item_id = i.id
        )
      )`,
      values: [JSON.stringify(tags)],
    })
  }
  if (type) {
    conditions.push({ sql: 'i.type = ?', values: [type] })
  }
  return conditions
}

/** `<key>.<id>`; a text key may hold dots, an id never does. */
function decodeCursor(cursor: string, { keyType }: ItemOrder) {
  const dot = cursor.lastIndexOf('.')
  const id = cursor.slice(dot + 1)
  const text = cursor.slice(0, dot)
  const key = keyType === 'number' ? Number(text) : text
  if (dot < 1 || !id || (keyType === 'number' && !Number.isSafeInteger(key))) {
    return null
  }
  return { id, key }
}

function pageSize(limit: number | undefined) {
  return limit !== undefined && Number.isFinite(limit)
    ? Math.min(Math.max(1, Math.trunc(limit)), MAX_PAGE_SIZE)
    : DEFAULT_PAGE_SIZE
}

/** One page of the items that meet `conditions` and the gallery filters. */
export async function listItems(
  db: D1Database,
  conditions: Condition[],
  order: ItemOrder,
  { cursor, limit, ...filters }: ItemListInput,
): Promise<Page<ItemRow>> {
  const size = pageSize(limit)
  const { direction, key } = order
  const all = [...conditions, ...filterConditions(filters)]
  const after = cursor ? decodeCursor(cursor, order) : null
  if (after) {
    const beyond = direction === 'DESC' ? '<' : '>'
    all.push({
      sql: `(${key} ${beyond} ? OR (${key} = ? AND i.id ${beyond} ?))`,
      values: [after.key, after.key, after.id],
    })
  }
  const where = all.length
    ? ` WHERE ${all.map(condition => condition.sql).join(' AND ')}`
    : ''
  const { results } = await db
    .prepare(
      `${selectItems(order)}${where} ORDER BY ${key} ${direction}, i.id ${direction} LIMIT ?`,
    )
    .bind(...all.flatMap(condition => condition.values), size + 1)
    .all<ItemRow>()
  const items = results.slice(0, size)
  const last = items.at(-1)
  return {
    items,
    nextCursor:
      results.length > size && last ? `${last.sort_key}.${last.id}` : null,
  }
}
