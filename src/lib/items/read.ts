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
/** Cursors travel in GET URLs, so they carry only the start of a long key. */
const CURSOR_KEY_LENGTH = 100
/** Sorts after any text that continues the text before it. */
const LAST_CHARACTER = '\u{10FFFF}'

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
  /** SQL expression, never null. A text key may only read the item, `i`. */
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

/** `<key>.<id>`, with a text key cut to `CURSOR_KEY_LENGTH` characters. */
function encodeCursor({ id, sort_key: key }: ItemRow) {
  // SQLite counts code points, and so does this.
  const text =
    typeof key === 'string'
      ? Array.from(key).slice(0, CURSOR_KEY_LENGTH).join('')
      : key
  return `${text}.${id}`
}

/** Reads `encodeCursor`; a text key may hold dots, an id never does. */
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

/** The items that come after the cursor's. */
function afterCursor(cursor: string, order: ItemOrder): Condition | null {
  const after = decodeCursor(cursor, order)
  if (!after) {
    return null
  }
  const { direction, key } = order
  const descending = direction === 'DESC'
  const condition = (place: string, values: Condition['values']) => ({
    sql: `(${key}, i.id) ${descending ? '<' : '>'} (${place}, ?)`,
    values: [...values, after.id],
  })
  if (
    typeof after.key === 'number' ||
    Array.from(after.key).length < CURSOR_KEY_LENGTH
  ) {
    return condition('?', [after.key])
  }
  // The key may be cut, so compare with the item's whole key. If the item is
  // gone or its key changed, go on from the first key with the same start:
  // that can repeat items, but never skips one.
  return condition(
    `coalesce((
      SELECT ${key} FROM items i
      WHERE i.id = ? AND substr(${key}, 1, ${CURSOR_KEY_LENGTH}) = ?
    ), ?)`,
    [after.id, after.key, descending ? after.key + LAST_CHARACTER : after.key],
  )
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
  const after = cursor ? afterCursor(cursor, order) : null
  if (after) {
    all.push(after)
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
    nextCursor: results.length > size && last ? encodeCursor(last) : null,
  }
}
