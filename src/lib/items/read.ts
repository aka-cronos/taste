import { z } from 'zod'
import { foldForFts, ftsWords } from '@/lib/items/fts-fold'
import type {
  GalleryImage,
  GalleryItem,
  GalleryMedia,
  ItemOrigin,
  ItemStatus,
  ItemType,
  OwnerItem,
} from '@/lib/items/model'
import { creditFor, mediaKind, mediaUrl, safeHttpUrl } from '@/lib/items/model'
import type { GalleryFilters } from '@/lib/items/search'
import { itemFiltersSchema } from '@/lib/items/search'
import { sha256Hex } from '@/lib/sha256'

/**
 * How stores read items from D1: the columns, the gallery filters and the
 * pages. The Item store and the Collection store build their lists on it, and
 * the Memory store reads evidence items with it; each decides which items its
 * caller may reach.
 */

const tagNamesSchema = z.array(z.string())

const DEFAULT_PAGE_SIZE = 48
const MAX_PAGE_SIZE = 100
/** Cursors travel in GET URLs, so they carry only the start of a long key. */
const CURSOR_KEY_LENGTH = 100
/** More than `encodeCursor` ever writes. */
const MAX_CURSOR_LENGTH = 512
/** Later words of a search are ignored. */
export const MAX_SEARCH_WORDS = 20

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
  /** JSON array of `MediaRow` with its `position`. */
  media: string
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

const mediaRowSchema = z.object({
  content_type: z.string().nullable(),
  display_key: z.string().nullable(),
  file_key: z.string(),
  height: z.number().nullable(),
  original_bytes: z.number().nullable(),
  placeholder: z.string().nullable(),
  preview_key: z.string().nullable(),
  width: z.number().nullable(),
})

/** What reads need of a stored file, from `item_media`. */
export type MediaRow = z.infer<typeof mediaRowSchema>

/** The `media` column of an `ItemRow`. */
const itemMediaSchema = z.array(mediaRowSchema.extend({ position: z.number() }))

const MEDIA_COLUMNS = [
  'content_type',
  'display_key',
  'file_key',
  'height',
  'original_bytes',
  'placeholder',
  'preview_key',
  'width',
] as const satisfies (keyof MediaRow)[]

/** Selects the columns of a `MediaRow` from the media alias `alias`. */
export function mediaColumns(alias: string) {
  return MEDIA_COLUMNS.map(column => `${alias}.${column}`).join(', ')
}

/** SQL for whether the media at `alias` is an image, like `mediaKind`. */
export function isImageSql(alias: string) {
  return `coalesce(${alias}.content_type, '') NOT LIKE 'video/%'`
}

const MEDIA_JSON = `json_object('position', m.position, ${MEDIA_COLUMNS.map(
  column => `'${column}', m.${column}`,
).join(', ')})`

/** What a list is ordered by. Ties are broken by id, in the same direction. */
export interface ItemOrder {
  direction: 'ASC' | 'DESC'
  /** The item's id in the index that holds the order; `i.id` by default. */
  id?: string
  /** A join the key needs, over the item alias `i`. */
  join?: string
  /** SQL expression, never null. A text key may only read the item, `i`. */
  key: string
  keyType: 'number' | 'text'
}

/** A key that is a column and not an expression, such as `i.published_at`. */
const COLUMN = /^\w+\.\w+$/u

/** Newest first by when an item was published or, in the inbox, saved. */
export const BY_ACTIVITY: ItemOrder = {
  direction: 'DESC',
  key: 'coalesce(i.published_at, i.created_at)',
  keyType: 'number',
}

export function selectItems({ join = '', key }: ItemOrder = BY_ACTIVITY) {
  return `SELECT
    i.id, i.type, i.status, i.origin, i.title, i.description, i.note,
    i.source_url, i.credit_author, i.credit_url,
    coalesce(i.published_at, i.created_at) AS published_at,
    ${key} AS sort_key,
    (
      SELECT json_group_array(t.normalized_name)
      FROM item_tags it JOIN tags t ON t.id = it.tag_id
      WHERE it.item_id = i.id
    ) AS tags,
    (
      SELECT json_group_array(${MEDIA_JSON})
      FROM item_media m WHERE m.item_id = i.id
    ) AS media
  FROM items i ${join}`
}

export function toGalleryImage(row: MediaRow): GalleryImage {
  return {
    height: row.height,
    url: mediaUrl(row.file_key),
    width: row.width,
    ...(row.display_key ? { displayUrl: mediaUrl(row.display_key) } : {}),
    ...(row.original_bytes ? { originalBytes: row.original_bytes } : {}),
    ...(row.placeholder ? { placeholder: row.placeholder } : {}),
    ...(row.preview_key ? { previewUrl: mediaUrl(row.preview_key) } : {}),
  }
}

function toGalleryMedia(row: MediaRow): GalleryMedia {
  return {
    ...toGalleryImage({ ...row, placeholder: null }),
    kind: mediaKind(row.content_type),
  }
}

export function toGalleryItem(row: ItemRow): GalleryItem {
  const files = itemMediaSchema
    .parse(JSON.parse(row.media))
    .sort((a, b) => a.position - b.position)
  const image = files.find(file => mediaKind(file.content_type) === 'image')
  return {
    credit: creditFor({
      creditAuthor: row.credit_author,
      creditUrl: row.credit_url,
      sourceUrl: row.source_url,
    }),
    description: row.description,
    id: row.id,
    image: image ? toGalleryImage(image) : null,
    media: files.map(toGalleryMedia),
    note: row.note,
    publishedAt: row.published_at,
    sourceUrl: safeHttpUrl(row.source_url),
    tags: tagNamesSchema
      .parse(JSON.parse(row.tags))
      .sort((a, b) => a.localeCompare(b)),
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

/**
 * The first words of a search that FTS5 tells apart, each one term to it.
 * Repeating one, even in another case or with other accents, adds work and no
 * meaning.
 */
function searchWords(q: string) {
  const words = new Map<string, string>()
  for (const word of ftsWords(q)) {
    const key = foldForFts(word)
    if (!words.has(key)) {
      words.set(key, word)
    }
    if (words.size === MAX_SEARCH_WORDS) {
      break
    }
  }
  return [...words.values()]
}

/** Predicates for the gallery filters, over the item alias `i`. */
function filterConditions(input: GalleryFilters): Condition[] {
  const { q, tags, type } = itemFiltersSchema.parse(input)
  const conditions: Condition[] = []
  if (q) {
    // Treat input as words, never as FTS operators or column selectors.
    const words = searchWords(q)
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
        SELECT 1 FROM json_each(?) wanted WHERE NOT EXISTS (
          SELECT 1 FROM tags t JOIN item_tags it ON it.tag_id = t.id
          WHERE t.normalized_name = wanted.value AND it.item_id = i.id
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

/** Tells whether a key too long for the cursor is still the same. */
async function fingerprint(key: string) {
  return (await sha256Hex(new TextEncoder().encode(key))).slice(0, 16)
}

/**
 * `<key>.<id>`. A text key that fills `CURSOR_KEY_LENGTH` characters is cut
 * there and followed by its fingerprint: `<start>.<fingerprint>.<id>`.
 */
async function encodeCursor({ id, sort_key: key }: ItemRow) {
  if (typeof key === 'string') {
    const characters = Array.from(key)
    if (characters.length >= CURSOR_KEY_LENGTH) {
      const start = characters.slice(0, CURSOR_KEY_LENGTH).join('')
      return `${start}.${await fingerprint(key)}.${id}`
    }
  }
  return `${key}.${id}`
}

interface DecodedCursor {
  id: string
  /** The whole key or, when there is a fingerprint, only its start. */
  key: number | string
  keyFingerprint?: string
}

/** Reads `encodeCursor`; a text key may hold dots, an id never does. */
function decodeCursor(
  cursor: string,
  { keyType }: ItemOrder,
): DecodedCursor | null {
  if (cursor.length > MAX_CURSOR_LENGTH) {
    return null
  }
  const dot = cursor.lastIndexOf('.')
  const id = cursor.slice(dot + 1)
  const text = cursor.slice(0, dot)
  if (dot < 1 || !id) {
    return null
  }
  if (keyType === 'number') {
    const key = Number(text)
    return Number.isSafeInteger(key) ? { id, key } : null
  }
  const characters = Array.from(text)
  return characters.length < CURSOR_KEY_LENGTH
    ? { id, key: text }
    : {
        id,
        key: characters.slice(0, CURSOR_KEY_LENGTH).join(''),
        // Skips the dot before it.
        keyFingerprint: characters.slice(CURSOR_KEY_LENGTH + 1).join(''),
      }
}

/** The items that come after the cursor's. */
async function afterCursor(
  db: D1Database,
  cursor: string,
  order: ItemOrder,
): Promise<Condition | null> {
  const after = decodeCursor(cursor, order)
  if (!after) {
    return null
  }
  const { direction, id = 'i.id', key } = order
  const descending = direction === 'DESC'
  let place = after.key
  if (after.keyFingerprint !== undefined) {
    // The cursor holds only the start of the key, so compare with the item's
    // whole key. If the item is gone or its key changed, go on from the first
    // key with the same start: that can repeat items, but never skips one.
    const item = await db
      .prepare(`SELECT ${key} AS sort_key FROM items i WHERE i.id = ?`)
      .bind(after.id)
      .first<{ sort_key: string }>()
    if (item && (await fingerprint(item.sort_key)) === after.keyFingerprint) {
      place = item.sort_key
    } else if (descending) {
      // `after.key` sorts before the keys it starts, so compare only starts.
      // As bytes: on text, SQLite's `substr` and `length` stop at a NUL.
      return {
        sql: `substr(CAST(${key} AS BLOB), 1, length(CAST(? AS BLOB))) <= CAST(? AS BLOB)`,
        values: [after.key, after.key],
      }
    }
  }
  const operator = descending ? '<' : '>'
  const next = `(${key}, ${id}) ${operator} (?, ?)`
  // On a column, the pair takes SQLite straight to the item in the index. It
  // cannot seek to a pair that starts with an expression, such as the activity,
  // only to the expression. On a column, that second bound would win over the
  // pair and read every tied item. No text key has an index.
  return order.keyType === 'text' || COLUMN.test(key)
    ? { sql: next, values: [place, after.id] }
    : {
        sql: `${key} ${operator}= ? AND ${next}`,
        values: [place, place, after.id],
      }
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
  const { direction, id = 'i.id', key } = order
  const all = [...conditions, ...filterConditions(filters)]
  const after = cursor ? await afterCursor(db, cursor, order) : null
  if (after) {
    all.push(after)
  }
  const where = all.length
    ? ` WHERE ${all.map(condition => condition.sql).join(' AND ')}`
    : ''
  const { results } = await db
    .prepare(
      `${selectItems(order)}${where} ORDER BY ${key} ${direction}, ${id} ${direction} LIMIT ?`,
    )
    .bind(...all.flatMap(condition => condition.values), size + 1)
    .all<ItemRow>()
  const items = results.slice(0, size)
  const last = items.at(-1)
  return {
    items,
    nextCursor: results.length > size && last ? await encodeCursor(last) : null,
  }
}
