import type {
  GalleryItem,
  GalleryPage,
  ItemOrigin,
  ItemStatus,
  ItemType,
  OwnerItem,
} from '@/lib/items/model'
import {
  creditFor,
  hostnameOf,
  mediaUrl,
  normalizeTagName,
  safeHttpUrl,
} from '@/lib/items/model'
import type { GalleryFilters } from '@/lib/items/search'
import { normalizeGalleryFilters } from '@/lib/items/search'

/**
 * The Item store: every read and write of items, tags, item tags and discard
 * entries in D1, and of item images in R2. No statement leaves this module.
 *
 * Visitor code gets `publicItems`, which can only reach published items.
 * Owner-only code gets `ownerItems`, which can do everything else.
 */

const DEFAULT_PAGE_SIZE = 48
const MAX_PAGE_SIZE = 100
/** The most inbox items the owner reviews at once. */
export const INBOX_PAGE_SIZE = 100
const DISCARDS_PAGE_SIZE = 200
const DISCARD_TITLE_MAX = 200

/** What identifies an item's source: its URL and original image hash. */
export interface ItemSource {
  contentHash: string | null
  sourceUrl: string | null
}

/**
 * Something the owner discarded from the inbox. Only what identifies the
 * source is kept, so agents do not save it again, and a label to show.
 */
export interface DiscardEntry {
  discardedAt: number
  id: number
  sourceHost: string | null
  sourceUrl: string | null
  title: string | null
}

/** A tag in use and how many items (of any status) use it. */
export interface OwnerTag {
  count: number
  name: string
}

export type ItemListInput = GalleryFilters & {
  cursor?: string
  limit?: number
}

export type OwnerListInput = ItemListInput & {
  /** `saved`: newest saved first, as the inbox shows. Default: activity. */
  order?: 'activity' | 'saved'
  status?: ItemStatus
}

export interface Page<T> {
  items: T[]
  nextCursor: string | null
}

/** An image to store with a new item. Dimensions are stored as given. */
export interface NewItemImage {
  bytes: ArrayBuffer | Uint8Array
  contentType: string
  height?: number | null
  width?: number | null
}

/** An item to save. Validating it and computing its source is the caller's. */
export interface NewItem extends ItemSource {
  creditAuthor: string | null
  creditUrl: string | null
  description: string
  image?: NewItemImage
  note: string | null
  origin: ItemOrigin
  status: ItemStatus
  tags: readonly string[]
  title: string | null
  type: ItemType
}

/** Fields to change on an item; omitted fields stay. Tags replace the list. */
export interface ItemChanges {
  creditAuthor?: string | null
  creditUrl?: string | null
  description?: string
  note?: string | null
  tags?: readonly string[]
  title?: string | null
}

export interface SavedItem {
  /** True when the source was already saved; its item gets the new tags. */
  duplicate: boolean
  item: OwnerItem
}

/**
 * How `save` handles a matching discard entry: `'clear'` removes it (manual
 * resave), while `'reject'` aborts the write inside the same batch and returns
 * the matching entry (agent saves).
 */
export type SaveDiscardPolicy = 'clear' | 'reject'
export type SaveOutcome = SavedItem | { discarded: DiscardEntry }

interface ItemRow {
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
  /** The timestamp the list is ordered by, for its cursor. */
  sort_at: number
  source_url: string | null
  status: ItemStatus
  /** JSON array of tag names. */
  tags: string
  title: string | null
  type: ItemType
}

const ORDER_BY = {
  activity: 'coalesce(i.published_at, i.created_at)',
  // Published items always have published_at; this keeps the index usable.
  published: 'i.published_at',
  saved: 'i.created_at',
} as const
type Order = keyof typeof ORDER_BY

function selectItems(order: Order = 'activity') {
  return `SELECT
    i.id, i.type, i.status, i.origin, i.title, i.description, i.note,
    i.source_url, i.credit_author, i.credit_url, i.image_key, i.image_width,
    i.image_height, coalesce(i.published_at, i.created_at) AS published_at,
    ${ORDER_BY[order]} AS sort_at,
    (
      SELECT json_group_array(t.normalized_name)
      FROM item_tags it JOIN tags t ON t.id = it.tag_id
      WHERE it.item_id = i.id
    ) AS tags
  FROM items i`
}

// D1 caps a statement at 100 bound parameters, so lists (ids, tags) are bound
// as one JSON array and expanded with json_each.
const IN_JSON = 'IN (SELECT value FROM json_each(?))'

/** The item, new or existing, with a source: ?1 new id, ?2 URL, ?3 hash. */
const SOURCE_MATCH = `SELECT id FROM items
  WHERE id = ?1 OR (?2 IS NOT NULL AND source_url = ?2)
    OR (?3 IS NOT NULL AND content_hash = ?3)
  ORDER BY CASE WHEN source_url = ?2 THEN 0 ELSE 1 END, created_at, id LIMIT 1`

const DISCARD_SELECT = `SELECT id, title, source_url AS sourceUrl,
  source_host AS sourceHost, discarded_at AS discardedAt FROM discards`
const DISCARD_MATCH =
  '(?1 IS NOT NULL AND source_url = ?1) OR (?2 IS NOT NULL AND content_hash = ?2)'
const DISCARD_MATCH_FOR_SAVE =
  '(?2 IS NOT NULL AND source_url = ?2) OR (?3 IS NOT NULL AND content_hash = ?3)'
const SOURCE_MATCH_NOT_DISCARDED = `SELECT id FROM items
  WHERE (id = ?1 OR (?2 IS NOT NULL AND source_url = ?2)
    OR (?3 IS NOT NULL AND content_hash = ?3))
    AND NOT EXISTS (SELECT 1 FROM discards WHERE ${DISCARD_MATCH_FOR_SAVE})
  ORDER BY CASE WHEN source_url = ?2 THEN 0 ELSE 1 END, created_at, id LIMIT 1`

/** Tags exist only while an item uses them. */
const DELETE_ORPHAN_TAGS = `DELETE FROM tags WHERE NOT EXISTS (
  SELECT 1 FROM item_tags WHERE item_tags.tag_id = tags.id
)`

function toGalleryItem(row: ItemRow): GalleryItem {
  return {
    credit: creditFor({
      creditAuthor: row.credit_author,
      creditUrl: row.credit_url,
      sourceUrl: row.source_url,
    }),
    description: row.description,
    id: row.id,
    image: row.image_key
      ? {
          height: row.image_height,
          url: mediaUrl(row.image_key),
          width: row.image_width,
        }
      : null,
    note: row.note,
    publishedAt: row.published_at,
    sourceUrl: safeHttpUrl(row.source_url),
    tags: (JSON.parse(row.tags) as string[]).sort((a, b) => a.localeCompare(b)),
    title: row.title,
    type: row.type,
  }
}

function toOwnerItem(row: ItemRow): OwnerItem {
  return {
    ...toGalleryItem(row),
    creditAuthor: row.credit_author,
    creditUrl: row.credit_url,
    origin: row.origin,
    status: row.status,
  }
}

/** A tag is its normalized name. */
function normalizeTags(tags: readonly string[]) {
  return [...new Set(tags.map(normalizeTagName).filter(Boolean))]
}

interface Condition {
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

function decodeCursor(cursor: string) {
  const dot = cursor.indexOf('.')
  const sortAt = Number(cursor.slice(0, dot))
  const id = cursor.slice(dot + 1)
  if (dot < 1 || !Number.isSafeInteger(sortAt) || !id) {
    return null
  }
  return { id, sortAt }
}

function pageSize(limit: number | undefined) {
  return limit !== undefined && Number.isFinite(limit)
    ? Math.min(Math.max(1, Math.trunc(limit)), MAX_PAGE_SIZE)
    : DEFAULT_PAGE_SIZE
}

/** One page of items, newest first by the given order. */
async function listItems(
  db: D1Database,
  conditions: Condition[],
  order: Order,
  { cursor, limit, ...filters }: ItemListInput,
): Promise<Page<ItemRow>> {
  const size = pageSize(limit)
  const column = ORDER_BY[order]
  const all = [...conditions, ...filterConditions(filters)]
  const after = cursor ? decodeCursor(cursor) : null
  if (after) {
    all.push({
      sql: `(${column} < ? OR (${column} = ? AND i.id < ?))`,
      values: [after.sortAt, after.sortAt, after.id],
    })
  }
  const where = all.length
    ? ` WHERE ${all.map(condition => condition.sql).join(' AND ')}`
    : ''
  const { results } = await db
    .prepare(
      `${selectItems(order)}${where} ORDER BY ${column} DESC, i.id DESC LIMIT ?`,
    )
    .bind(...all.flatMap(condition => condition.values), size + 1)
    .all<ItemRow>()
  const items = results.slice(0, size)
  const last = items.at(-1)
  return {
    items,
    nextCursor:
      results.length > size && last ? `${last.sort_at}.${last.id}` : null,
  }
}

const PUBLISHED: Condition = { sql: "i.status = 'published'", values: [] }

/** Reads for visitors. Only published items can be reached through it. */
export function publicItems(db: D1Database) {
  return {
    /** Published items, newest first, one page at a time. */
    async list(input: ItemListInput = {}): Promise<GalleryPage> {
      const page = await listItems(db, [PUBLISHED], 'published', input)
      return { ...page, items: page.items.map(toGalleryItem) }
    },

    /** A published item, or null when it does not exist or is in the inbox. */
    async get(id: string): Promise<GalleryItem | null> {
      const row = await db
        .prepare(`${selectItems()} WHERE ${PUBLISHED.sql} AND i.id = ?`)
        .bind(id)
        .first<ItemRow>()
      return row ? toGalleryItem(row) : null
    },

    /** Tags of published items; inbox-only tags stay private. */
    async tags(): Promise<string[]> {
      const { results } = await db
        .prepare(`SELECT DISTINCT t.normalized_name AS name
          FROM tags t JOIN item_tags it ON it.tag_id = t.id
          JOIN items i ON i.id = it.item_id
          WHERE ${PUBLISHED.sql} ORDER BY t.normalized_name`)
        .all<{ name: string }>()
      return results.map(tag => tag.name)
    },

    /**
     * Who may see a stored file: anyone for a published item's file, the
     * owner only for an inbox item's, nobody when no item points at it.
     */
    async mediaVisibility(
      key: string,
    ): Promise<'public' | 'private' | 'missing'> {
      const status = await db
        .prepare('SELECT status FROM items WHERE image_key = ?')
        .bind(key)
        .first<ItemStatus>('status')
      if (!status) {
        return 'missing'
      }
      return status === 'published' ? 'public' : 'private'
    },
  }
}

export interface OwnerStorage {
  bucket: Pick<R2Bucket, 'delete' | 'put'>
  db: D1Database
}

/** Reads and writes for the owner and their agents: items in any status. */
export function ownerItems({ db, bucket }: OwnerStorage) {
  async function get(id: string): Promise<OwnerItem | null> {
    const row = await db
      .prepare(`${selectItems()} WHERE i.id = ?`)
      .bind(id)
      .first<ItemRow>()
    return row ? toOwnerItem(row) : null
  }

  /** Statements that add tags to the item `itemSql` selects (params ?1–?3). */
  function linkTags(itemSql: string, params: unknown[], tags: string[]) {
    const json = JSON.stringify(tags)
    const tagIndex = params.length + 1
    return [
      db
        .prepare(`INSERT INTO tags (name, normalized_name)
          SELECT value, value FROM json_each(?${tagIndex})
          WHERE EXISTS (${itemSql}) ON CONFLICT DO NOTHING`)
        .bind(...params, json),
      db
        .prepare(`INSERT INTO item_tags (item_id, tag_id)
          SELECT (${itemSql}), t.id FROM tags t
          WHERE (${itemSql}) IS NOT NULL
            AND t.normalized_name IN (SELECT value FROM json_each(?${tagIndex}))
          ON CONFLICT DO NOTHING`)
        .bind(...params, json),
    ]
  }

  /**
   * Deletes stored files after their rows are gone, and only the files of
   * rows a batch did delete, so a failed batch or an item published in the
   * meantime keeps its file. A failure in R2 leaves orphaned files, never a
   * row without its file.
   */
  async function deleteObjects(keys: (string | null)[]) {
    const present = [
      ...new Set(keys.filter((key): key is string => key !== null)),
    ]
    if (present.length > 0) {
      await bucket.delete(present)
    }
  }

  /**
   * Inserts the item unless its source is saved already (?1 new id, ?2 URL,
   * ?3 hash). When `rejectDiscarded` is true, also blocks the insert if a
   * matching discard entry exists. D1 runs batches one at a time, so
   * concurrent saves and discards serialize cleanly.
   */
  function insertNew(
    input: NewItem,
    match: unknown[],
    key: string | null,
    rejectDiscarded: boolean,
  ) {
    const now = Date.now()
    const discardGuard = rejectDiscarded
      ? ` AND NOT EXISTS (SELECT 1 FROM discards WHERE ${DISCARD_MATCH_FOR_SAVE})`
      : ''
    return db
      .prepare(`INSERT INTO items (id, type, title, description, note,
        source_url, origin, status, content_hash, image_key, image_width,
        image_height, created_at, updated_at, published_at, credit_author,
        credit_url)
      SELECT ?1, ?4, ?5, ?6, ?7, ?2, ?8, ?9, ?3, ?10, ?11, ?12, ?13, ?13,
        ?14, ?15, ?16
      WHERE NOT EXISTS (
        SELECT 1 FROM items WHERE (?2 IS NOT NULL AND source_url = ?2)
          OR (?3 IS NOT NULL AND content_hash = ?3)
      )${discardGuard}`)
      .bind(
        ...match,
        input.type,
        input.title || null,
        input.description,
        input.note || null,
        input.origin,
        input.status,
        key,
        input.image?.width ?? null,
        input.image?.height ?? null,
        now,
        input.status === 'published' ? now : null,
        input.creditAuthor || null,
        input.creditUrl || null,
      )
  }

  /**
   * Deletes a new item's stored file when no item uses it: the save was a
   * duplicate or failed. A failure that committed after all keeps it.
   */
  async function deleteUnusedObject(key: string) {
    const owned = await db
      .prepare('SELECT 1 FROM items WHERE image_key = ?')
      .bind(key)
      .first()
    if (!owned) {
      await bucket.delete(key)
    }
  }

  function saveStatements(
    input: NewItem,
    match: unknown[],
    key: string | null,
    tags: string[],
    reject: boolean,
  ) {
    const itemMatch = reject ? SOURCE_MATCH_NOT_DISCARDED : SOURCE_MATCH
    const discardStep = reject
      ? db
          .prepare(
            `${DISCARD_SELECT} WHERE ${DISCARD_MATCH} ORDER BY discarded_at DESC LIMIT 1`,
          )
          .bind(input.sourceUrl, input.contentHash)
      : // An item and a discard entry never share a source.
        db
          .prepare(`DELETE FROM discards WHERE ${DISCARD_MATCH}`)
          .bind(input.sourceUrl, input.contentHash)
    return [
      ...(reject ? [discardStep] : []),
      insertNew(input, match, key, reject),
      ...(reject ? [] : [discardStep]),
      ...(tags.length ? linkTags(itemMatch, match, tags) : []),
      db.prepare(`${selectItems()} WHERE i.id = (${itemMatch})`).bind(...match),
    ]
  }

  /**
   * Saves an item, or returns the existing item with the same source with
   * the new tags merged in. With `'clear'` (default), saving a source removes
   * its discard entry. With `'reject'`, a matching discard entry checked in
   * the same batch aborts the write and returns `{ discarded }`. The image is
   * stored only when the item is new.
   */
  async function save(
    input: NewItem,
    discardPolicy?: 'clear',
  ): Promise<SavedItem>
  async function save(
    input: NewItem,
    discardPolicy: SaveDiscardPolicy,
  ): Promise<SaveOutcome>
  async function save(
    input: NewItem,
    discardPolicy: SaveDiscardPolicy = 'clear',
  ): Promise<SaveOutcome> {
    const id = crypto.randomUUID()
    const key = input.image ? `items/${id}` : null
    const match = [id, input.sourceUrl, input.contentHash]
    const tags = normalizeTags(input.tags)
    const reject = discardPolicy === 'reject'
    if (input.image && key) {
      await bucket.put(key, input.image.bytes, {
        httpMetadata: { contentType: input.image.contentType },
      })
    }
    let saved: ItemRow | undefined
    try {
      const results = await db.batch<unknown>(
        saveStatements(input, match, key, tags, reject),
      )
      const discarded = reject
        ? (results[0]?.results[0] as DiscardEntry | undefined)
        : undefined
      if (discarded) {
        return { discarded }
      }
      saved = results.at(-1)?.results[0] as ItemRow | undefined
      if (!saved) {
        throw new Error('The item could not be saved.')
      }
      return { duplicate: saved.id !== id, item: toOwnerItem(saved) }
    } finally {
      if (key && saved?.id !== id) {
        try {
          await deleteUnusedObject(key)
        } catch (error) {
          console.error('Failed to clean up unused image object:', key, error)
        }
      }
    }
  }

  return {
    get,

    /** Items in any status, newest first, one page at a time. */
    async list({
      order = 'activity',
      status,
      ...input
    }: OwnerListInput = {}): Promise<Page<OwnerItem>> {
      const conditions = status
        ? [{ sql: 'i.status = ?', values: [status] }]
        : []
      const page = await listItems(db, conditions, order, input)
      return { ...page, items: page.items.map(toOwnerItem) }
    },

    /** The saved item with this source URL or original image, if any. */
    async find(source: ItemSource): Promise<OwnerItem | null> {
      const row = await db
        .prepare(`${selectItems()} WHERE i.id = (${SOURCE_MATCH})`)
        .bind(null, source.sourceUrl, source.contentHash)
        .first<ItemRow>()
      return row ? toOwnerItem(row) : null
    },

    /** How many items there are, or how many have the given status. */
    async count(status?: ItemStatus): Promise<number> {
      return (
        (await db
          .prepare(
            'SELECT count(*) AS count FROM items WHERE ?1 IS NULL OR status = ?1',
          )
          .bind(status ?? null)
          .first<number>('count')) ?? 0
      )
    },

    /** Every tag in use, with how many items use it. */
    async tags(): Promise<OwnerTag[]> {
      const { results } = await db
        .prepare(`SELECT t.normalized_name AS name, count(*) AS count
          FROM tags t JOIN item_tags it ON it.tag_id = t.id
          GROUP BY t.id ORDER BY t.normalized_name`)
        .all<OwnerTag>()
      return results
    },

    save,

    /**
     * Changes the given fields of an item. Empty optional text is stored as
     * null. Returns the item, or null when it does not exist.
     */
    async update(id: string, changes: ItemChanges): Promise<OwnerItem | null> {
      const { tags, ...fields } = changes
      const patch = {
        ...fields,
        ...Object.fromEntries(
          (['creditAuthor', 'creditUrl', 'note', 'title'] as const)
            .filter(field => field in fields)
            .map(field => [field, fields[field] || null]),
        ),
      }
      const column = (field: keyof typeof patch, name: string) =>
        `${name} = CASE WHEN json_type(?1, '$.${field}') IS NULL THEN ${name}
          ELSE json_extract(?1, '$.${field}') END`
      const item = 'SELECT id FROM items WHERE id = ?1'
      await db.batch([
        db
          .prepare(
            `UPDATE items SET ${[
              column('title', 'title'),
              column('description', 'description'),
              column('note', 'note'),
              column('creditAuthor', 'credit_author'),
              column('creditUrl', 'credit_url'),
            ].join(', ')}, updated_at = ?2 WHERE id = ?3`,
          )
          .bind(JSON.stringify(patch), Date.now(), id),
        ...(tags
          ? [
              db.prepare('DELETE FROM item_tags WHERE item_id = ?').bind(id),
              ...linkTags(item, [id], normalizeTags(tags)),
              db.prepare(DELETE_ORPHAN_TAGS),
            ]
          : []),
      ])
      return get(id)
    },

    /**
     * Moves items to a status; publishing keeps the first publication date.
     * Returns how many items changed: missing items and items already in the
     * status do not count.
     */
    async setStatus(
      ids: readonly string[],
      status: ItemStatus,
    ): Promise<number> {
      if (ids.length === 0) {
        return 0
      }
      const { results } = await db
        .prepare(`UPDATE items SET status = ?1, updated_at = ?2,
          published_at = CASE WHEN ?1 = 'published'
            THEN coalesce(published_at, ?2) ELSE published_at END
          WHERE status <> ?1 AND id ${IN_JSON.replace('?', '?3')}
          RETURNING id`)
        .bind(status, Date.now(), JSON.stringify(ids))
        .all()
      return results.length
    },

    /**
     * Deletes items in any status with their stored files, and remembers
     * nothing, so agents may save them again. Returns how many were deleted.
     */
    async remove(ids: readonly string[]): Promise<number> {
      if (ids.length === 0) {
        return 0
      }
      const [deleted] = await db.batch<{ image_key: string | null }>([
        db
          .prepare(
            `DELETE FROM items WHERE id ${IN_JSON} RETURNING id, image_key`,
          )
          .bind(JSON.stringify(ids)),
        db.prepare(DELETE_ORPHAN_TAGS),
      ])
      const rows = deleted?.results ?? []
      await deleteObjects(rows.map(row => row.image_key))
      return rows.length
    },

    /**
     * Deletes inbox items with their stored files and records a discard entry
     * for each one that has a source, so agents do not save it again.
     * Published items are skipped. Returns how many were discarded.
     */
    async discard(ids: readonly string[]): Promise<number> {
      if (ids.length === 0) {
        return 0
      }
      const { results } = await db
        .prepare(`SELECT id, source_url, title, description
          FROM items WHERE status = 'inbox' AND id ${IN_JSON}`)
        .bind(JSON.stringify(ids))
        .all<{
          description: string
          id: string
          source_url: string | null
          title: string | null
        }>()
      if (results.length === 0) {
        return 0
      }
      const labels = JSON.stringify(
        results.map(row => {
          const label = (row.title || row.description).trim()
          return {
            host: hostOf(row.source_url),
            id: row.id,
            title: label ? label.slice(0, DISCARD_TITLE_MAX) : null,
          }
        }),
      )
      const selected = `SELECT json_extract(value, '$.id') FROM json_each(?1)`
      // Rows are read again inside the batch, so an item published in the
      // meantime is neither recorded nor deleted, and keeps its file.
      const [, deleted] = await db.batch<{ image_key: string | null }>([
        db
          .prepare(`INSERT INTO discards (source_url, content_hash, title,
            source_host, discarded_at)
          SELECT i.source_url, i.content_hash, json_extract(l.value, '$.title'),
            json_extract(l.value, '$.host'), ?2
          FROM json_each(?1) l JOIN items i ON i.id = json_extract(l.value, '$.id')
          WHERE i.status = 'inbox'
            AND (i.source_url IS NOT NULL OR i.content_hash IS NOT NULL)`)
          .bind(labels, Date.now()),
        db
          .prepare(`DELETE FROM items WHERE status = 'inbox'
            AND id IN (${selected}) RETURNING id, image_key`)
          .bind(labels),
        db.prepare(DELETE_ORPHAN_TAGS),
      ])
      const rows = deleted?.results ?? []
      await deleteObjects(rows.map(row => row.image_key))
      return rows.length
    },

    /** The discard entry matching a source URL or image hash, if any. */
    findDiscard(source: ItemSource): Promise<DiscardEntry | null> {
      if (!(source.sourceUrl || source.contentHash)) {
        return Promise.resolve(null)
      }
      return db
        .prepare(
          `${DISCARD_SELECT} WHERE ${DISCARD_MATCH} ORDER BY discarded_at DESC LIMIT 1`,
        )
        .bind(source.sourceUrl, source.contentHash)
        .first<DiscardEntry>()
    },

    /** Discard entries, newest first, and how many there are in total. */
    async discards(
      limit = DISCARDS_PAGE_SIZE,
    ): Promise<{ count: number; entries: DiscardEntry[] }> {
      const [entries, count] = await db.batch<unknown>([
        db
          .prepare(
            `${DISCARD_SELECT} ORDER BY discarded_at DESC, id DESC LIMIT ?`,
          )
          .bind(limit),
        db.prepare('SELECT count(*) AS count FROM discards'),
      ])
      return {
        count: (count?.results[0] as { count: number } | undefined)?.count ?? 0,
        entries: (entries?.results ?? []) as DiscardEntry[],
      }
    },

    /**
     * Forgets a discard entry, so agents can save that source again. Returns
     * whether an entry was removed.
     */
    async forget(id: number): Promise<boolean> {
      const { results } = await db
        .prepare('DELETE FROM discards WHERE id = ? RETURNING id')
        .bind(id)
        .all()
      return results.length > 0
    },
  }
}

export type OwnerItems = ReturnType<typeof ownerItems>

function hostOf(url: string | null) {
  if (!url) {
    return null
  }
  try {
    return hostnameOf(url)
  } catch {
    return null
  }
}
