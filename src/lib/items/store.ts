import '@tanstack/react-start/server-only'
import { INBOX_SELECTION_MAX } from '@/lib/items/edit-input'
import type {
  GalleryItem,
  GalleryPage,
  ItemOrigin,
  ItemStatus,
  ItemType,
  OwnerItem,
} from '@/lib/items/model'
import { hostnameOf, normalizeTagName } from '@/lib/items/model'
import type {
  Condition,
  ItemListInput,
  ItemOrder,
  ItemRow,
  Page,
} from '@/lib/items/read'
import {
  BY_ACTIVITY,
  isImageSql,
  listItems,
  selectItems,
  toGalleryItem,
  toOwnerItem,
} from '@/lib/items/read'

/**
 * The Item store: every read and write of items, tags, item tags and discard
 * entries in D1, and of item media in R2. How items are read is shared with
 * the other stores through `read.ts`; no other statement leaves this module.
 *
 * Visitor code gets `publicItems`, which can only reach published items.
 * Owner-only code gets `ownerItems`, which can do everything else.
 */

/** The most inbox items the owner reviews at once. */
export const INBOX_PAGE_SIZE = INBOX_SELECTION_MAX
const DISCARDS_PAGE_SIZE = 200
const DISCARD_TITLE_MAX = 200

/** What identifies an item's source: its URL and the hashes of its files. */
export interface ItemSource {
  contentHashes: readonly string[]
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

export type OwnerListInput = ItemListInput & {
  /** `saved`: newest saved first, as the inbox shows. Default: activity. */
  order?: 'activity' | 'saved'
  status?: ItemStatus
}

/** A file to store with a new item. Dimensions are stored as given. */
export interface NewItemMedia {
  bytes: ArrayBuffer | Uint8Array
  /** Hash of the bytes, or null when the file does not identify the item. */
  contentHash: string | null
  contentType: string
  height?: number | null
  width?: number | null
}

/** What was made of a stored image; a missing version was not worth storing. */
export interface ImageVariants {
  /** WebP for the item's detail. */
  display?: Uint8Array
  height?: number
  originalBytes: number
  /** WebP for lists. */
  preview?: Uint8Array
  width?: number
}

/** An item to save. Validating it and computing its source is the caller's. */
export interface NewItem {
  creditAuthor: string | null
  creditUrl: string | null
  description: string
  /**
   * The item's files, in order. `save` takes one at a time and stores it
   * before asking for the next, so an async source that loads them on demand
   * never holds them all in memory. If it throws, nothing is saved.
   */
  media?: AsyncIterable<NewItemMedia> | Iterable<NewItemMedia>
  note: string | null
  origin: ItemOrigin
  sourceUrl: string | null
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

const ORDERS = {
  activity: BY_ACTIVITY,
  // Published items always have published_at; this keeps the index usable.
  published: { ...BY_ACTIVITY, key: 'i.published_at' },
  saved: { ...BY_ACTIVITY, key: 'i.created_at' },
} satisfies Record<string, ItemOrder>

// D1 caps a statement at 100 bound parameters, so lists (ids, tags) are bound
// as one JSON array and expanded with json_each.
const IN_JSON = 'IN (SELECT value FROM json_each(?))'

/**
 * Matches the rows of `items` or `discards` that share a source: the same URL,
 * or any of the file hashes in a JSON array.
 */
function bySource(
  table: 'discards' | 'items',
  urlParam: number,
  hashesParam: number,
) {
  const hashes =
    table === 'items'
      ? 'SELECT item_id FROM item_media'
      : 'SELECT discard_id FROM discard_hashes'
  return `source_url = ?${urlParam} OR id IN (${hashes}
    WHERE content_hash IN (SELECT value FROM json_each(?${hashesParam})))`
}

const DISCARD_SELECT = `SELECT id, title, source_url AS sourceUrl,
  source_host AS sourceHost, discarded_at AS discardedAt FROM discards`
const DISCARD_MATCH = bySource('discards', 1, 2)
const DISCARD_LOOKUP = `${DISCARD_SELECT} WHERE ${DISCARD_MATCH} ORDER BY discarded_at DESC LIMIT 1`
const NOT_DISCARDED = `NOT EXISTS (SELECT 1 FROM discards WHERE ${bySource('discards', 2, 3)})`

/** The item, new or existing, with a source: ?1 new id, ?2 URL, ?3 hashes. */
function sourceMatch(guard?: string) {
  const where = guard
    ? `(id = ?1 OR ${bySource('items', 2, 3)}) AND ${guard}`
    : `id = ?1 OR ${bySource('items', 2, 3)}`
  return `SELECT id FROM items
  WHERE ${where}
  ORDER BY CASE WHEN source_url = ?2 THEN 0 ELSE 1 END, created_at, id LIMIT 1`
}

const SOURCE_MATCH = sourceMatch()
const SOURCE_MATCH_NOT_DISCARDED = sourceMatch(NOT_DISCARDED)

/** Tags exist only while an item uses them. */
const DELETE_ORPHAN_TAGS = `DELETE FROM tags WHERE NOT EXISTS (
  SELECT 1 FROM item_tags WHERE item_tags.tag_id = tags.id
)`

/**
 * New keys for the lighter versions of the image at `key`. Every attempt to
 * store them gets its own, so cleaning up after one never touches the files of
 * another.
 */
function newVariantKeys(key: string) {
  const folder = `${key}/${crypto.randomUUID()}`
  return { display: `${folder}/display`, preview: `${folder}/preview` }
}

/** A tag is its normalized name. */
function normalizeTags(tags: readonly string[]) {
  return [...new Set(tags.map(normalizeTagName).filter(Boolean))]
}

const PUBLISHED: Condition = { sql: "i.status = 'published'", values: [] }

/** Reads for visitors. Only published items can be reached through it. */
export function publicItems(db: D1Database) {
  return {
    /** Published items, newest first, one page at a time. */
    async list(input: ItemListInput = {}): Promise<GalleryPage> {
      const page = await listItems(db, [PUBLISHED], ORDERS.published, input)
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
        .prepare(`SELECT i.status FROM item_media m
          JOIN items i ON i.id = m.item_id WHERE ${pointsAt('?1')}`)
        .bind(key)
        .first<ItemStatus>('status')
      if (!status) {
        return 'missing'
      }
      return status === 'published' ? 'public' : 'private'
    },
  }
}

/** Columns with the keys of one of an item's stored files. */
const FILE_KEYS = 'file_key, preview_key, display_key'
type FileKeysRow = Record<
  'display_key' | 'file_key' | 'preview_key',
  string | null
>
/** What the batches that delete items return: their files, then their ids. */
type DeletedRow = FileKeysRow | { id: string }

/** Matches the media `m` whose original or lighter version has a key. */
function pointsAt(key: string) {
  return `(m.file_key = ${key} OR m.preview_key = ${key} OR m.display_key = ${key})`
}

/** R2 deletes at most this many files per call. */
const MAX_FILES_PER_DELETE = 1000

/** An image waiting for its lighter versions, its placeholder or both. */
export interface PendingImage {
  itemId: string
  key: string
  needsPlaceholder: boolean
  needsVariants: boolean
}

/** A stored file, ready to be recorded as a row of `item_media`. */
interface StoredMedia {
  bytes: number
  contentHash: string | null
  contentType: string
  height: number | null
  key: string
  position: number
  width: number | null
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
   * row without its file. Variants stored but not yet recorded are deleted by
   * the `addVariants` call that stored them.
   */
  async function deleteFiles(rows: FileKeysRow[]) {
    const keys = rows
      .flatMap(row => [row.file_key, row.preview_key, row.display_key])
      .filter(key => key !== null)
    for (let from = 0; from < keys.length; from += MAX_FILES_PER_DELETE) {
      // biome-ignore lint/performance/noAwaitInLoops: one call is the norm
      await bucket.delete(keys.slice(from, from + MAX_FILES_PER_DELETE))
    }
  }

  /**
   * Inserts the item unless its source is saved already (?1 new id, ?2 URL,
   * ?3 hashes). When `rejectDiscarded` is true, also blocks the insert if a
   * matching discard entry exists. D1 runs batches one at a time, so
   * concurrent saves and discards serialize cleanly.
   */
  function insertNew(
    input: NewItem,
    match: unknown[],
    cover: StoredMedia | undefined,
    rejectDiscarded: boolean,
  ) {
    const now = Date.now()
    const discardGuard = rejectDiscarded ? ` AND ${NOT_DISCARDED}` : ''
    return db
      .prepare(`INSERT INTO items (id, type, title, description, note,
        source_url, origin, status, content_hash, image_key, image_width,
        image_height, created_at, updated_at, published_at, credit_author,
        credit_url, original_bytes)
      SELECT ?1, ?4, ?5, ?6, ?7, ?2, ?8, ?9, ?18, ?10, ?11, ?12, ?13, ?13,
        ?14, ?15, ?16, ?17
      WHERE NOT EXISTS (
        SELECT 1 FROM items WHERE ${bySource('items', 2, 3)}
      )${discardGuard}`)
      .bind(
        ...match,
        input.type,
        input.title || null,
        input.description,
        input.note || null,
        input.origin,
        input.status,
        cover?.key ?? null,
        cover?.width ?? null,
        cover?.height ?? null,
        now,
        input.status === 'published' ? now : null,
        input.creditAuthor || null,
        input.creditUrl || null,
        cover?.bytes ?? null,
        cover?.contentHash ?? null,
      )
  }

  /**
   * Records the files of a new item (?1), if its insert went through. The
   * insert already added the cover, through a trigger that cannot know its
   * type, so this replaces that row.
   */
  function insertMedia(id: string, media: StoredMedia[]) {
    const field = (name: keyof StoredMedia) =>
      `json_extract(value, '$.${name}')`
    return db
      .prepare(`INSERT OR REPLACE INTO item_media (item_id, position, file_key,
        content_type, width, height, content_hash, original_bytes)
      SELECT ?1, ${field('position')}, ${field('key')},
        ${field('contentType')}, ${field('width')}, ${field('height')},
        ${field('contentHash')}, ${field('bytes')}
      FROM json_each(?2) WHERE EXISTS (SELECT 1 FROM items WHERE id = ?1)`)
      .bind(id, JSON.stringify(media))
  }

  /**
   * Deletes the files a write replaced, or stored and did not record, except
   * those a row points at: a write that committed after all keeps its own.
   * Never throws, so the write's own error is the one that surfaces.
   */
  async function deleteUnusedFiles(keys: string[]) {
    if (keys.length === 0) {
      return
    }
    try {
      const { results } = await db
        .prepare(`SELECT f.value AS key FROM json_each(?) f WHERE NOT EXISTS (
          SELECT 1 FROM item_media m WHERE ${pointsAt('f.value')})`)
        .bind(JSON.stringify(keys))
        .all<{ key: string }>()
      if (results.length > 0) {
        await bucket.delete(results.map(({ key }) => key))
      }
    } catch (error) {
      console.error('Failed to clean up unused media files:', keys, error)
    }
  }

  /**
   * Stores the files of a new item one by one. A file repeated in the list is
   * kept once. Every key goes to `written` before its upload, so the caller
   * can clean up whatever happens.
   */
  async function storeMedia(
    id: string,
    files: NonNullable<NewItem['media']>,
    written: string[],
  ) {
    const media: StoredMedia[] = []
    for await (const { bytes, contentHash, contentType, ...size } of files) {
      if (contentHash && media.some(file => file.contentHash === contentHash)) {
        continue
      }
      const key =
        media.length === 0
          ? `items/${id}`
          : `items/${id}/${crypto.randomUUID()}`
      written.push(key)
      await bucket.put(key, bytes, { httpMetadata: { contentType } })
      media.push({
        bytes: bytes.byteLength,
        contentHash,
        contentType,
        height: size.height ?? null,
        key,
        position: media.length,
        width: size.width ?? null,
      })
    }
    return media
  }

  function saveStatements(
    input: NewItem,
    id: string,
    media: StoredMedia[],
    reject: boolean,
  ) {
    const hashes = JSON.stringify(
      media.flatMap(({ contentHash }) => contentHash ?? []),
    )
    const match = [id, input.sourceUrl, hashes]
    const tags = normalizeTags(input.tags)
    const itemMatch = reject ? SOURCE_MATCH_NOT_DISCARDED : SOURCE_MATCH
    const discardStep = reject
      ? db.prepare(DISCARD_LOOKUP).bind(input.sourceUrl, hashes)
      : // An item and a discard entry never share a source.
        db
          .prepare(`DELETE FROM discards WHERE ${DISCARD_MATCH}`)
          .bind(input.sourceUrl, hashes)
    return [
      ...(reject ? [discardStep] : []),
      insertNew(input, match, media[0], reject),
      ...(media.length ? [insertMedia(id, media)] : []),
      ...(reject ? [] : [discardStep]),
      ...(tags.length ? linkTags(itemMatch, match, tags) : []),
      db.prepare(`${selectItems()} WHERE i.id = (${itemMatch})`).bind(...match),
    ]
  }

  /**
   * Saves an item, or returns the existing item with the same source with
   * the new tags merged in. With `'clear'` (default), saving a source removes
   * its discard entry. With `'reject'`, a matching discard entry checked in
   * the same batch aborts the write and returns `{ discarded }`. Files are
   * kept only when the item is new: whatever else happens, an error from
   * `input.media` included, the ones already stored are deleted again.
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
    const reject = discardPolicy === 'reject'
    const written: string[] = []
    let saved: ItemRow | undefined
    try {
      const media = await storeMedia(id, input.media ?? [], written)
      const results = await db.batch<DiscardEntry | ItemRow>(
        saveStatements(input, id, media, reject),
      )
      const discarded = reject ? results[0]?.results[0] : undefined
      if (discarded && 'discardedAt' in discarded) {
        return { discarded }
      }
      const row = results.at(-1)?.results[0]
      if (!(row && 'sort_key' in row)) {
        throw new Error('The item could not be saved.')
      }
      saved = row
      return { duplicate: saved.id !== id, item: toOwnerItem(saved) }
    } finally {
      if (saved?.id !== id) {
        await deleteUnusedFiles(written)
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
      const page = await listItems(db, conditions, ORDERS[order], input)
      return { ...page, items: page.items.map(toOwnerItem) }
    },

    /** The saved item with this source URL or any of these files, if any. */
    async find(source: ItemSource): Promise<OwnerItem | null> {
      const row = await db
        .prepare(`${selectItems()} WHERE i.id = (${SOURCE_MATCH})`)
        .bind(null, source.sourceUrl, JSON.stringify(source.contentHashes))
        .first<ItemRow>()
      return row ? toOwnerItem(row) : null
    },

    /** How many items there are, or how many have the given status. */
    async count(status?: ItemStatus): Promise<number> {
      const all = 'SELECT count(*) AS count FROM items'
      const statement = status
        ? db.prepare(`${all} WHERE status = ?`).bind(status)
        : db.prepare(all)
      return (await statement.first<number>('count')) ?? 0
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
     * Images whose variants or placeholder are not settled, of one item or of
     * all, by key after `after`. Videos get neither, so they never wait.
     */
    async pendingImages({
      after = '',
      itemId,
      limit,
    }: {
      after?: string
      itemId?: string
      limit: number
    }): Promise<PendingImage[]> {
      const { results } = await db
        .prepare(`SELECT m.item_id, m.file_key, m.variants_at, m.placeholder_at
          FROM item_media m
          WHERE (m.variants_at IS NULL OR m.placeholder_at IS NULL)
            AND ${isImageSql('m')} AND m.file_key > ?1
            ${itemId === undefined ? '' : 'AND m.item_id = ?3'}
          ORDER BY m.file_key LIMIT ?2`)
        .bind(after, limit, ...(itemId === undefined ? [] : [itemId]))
        .all<{
          file_key: string
          item_id: string
          placeholder_at: number | null
          variants_at: number | null
        }>()
      return results.map(row => ({
        itemId: row.item_id,
        key: row.file_key,
        needsPlaceholder: row.placeholder_at === null,
        needsVariants: row.variants_at === null,
      }))
    },

    /**
     * Settles the placeholder of the image at `key`; null when it gets none.
     * The first one recorded stays.
     */
    async addPlaceholder(
      key: string,
      placeholder: string | null,
    ): Promise<void> {
      await db
        .prepare(`UPDATE item_media SET placeholder = ?2, placeholder_at = ?3
          WHERE file_key = ?1 AND placeholder_at IS NULL`)
        .bind(key, placeholder, Date.now())
        .run()
    },

    /**
     * Stores the variants of the image at `key` and settles them, so the
     * backfill skips it from then on. The variants it had, if any, stay until
     * the new ones are recorded, and are then deleted. When another call
     * settled them first, its variants stay. Files that end up unrecorded,
     * because of that, a deleted item or a failure in R2 or D1, are deleted
     * again.
     */
    async addVariants(
      key: string,
      { display, height, originalBytes, preview, width }: ImageVariants,
    ): Promise<void> {
      const keys = newVariantKeys(key)
      const files = [
        { bytes: preview, name: keys.preview },
        { bytes: display, name: keys.display },
      ].flatMap(({ bytes, name }) => (bytes ? [{ bytes, name }] : []))
      const replaced = await db
        .prepare(`SELECT preview_key, display_key FROM item_media
          WHERE file_key = ?1 AND variants_at IS NULL`)
        .bind(key)
        .first<Pick<FileKeysRow, 'display_key' | 'preview_key'>>()
      const old = [replaced?.preview_key, replaced?.display_key].filter(
        name => typeof name === 'string',
      )
      let recorded = false
      try {
        // Every put settles before the cleanup, so none lands after it.
        const puts = await Promise.allSettled(
          files.map(({ bytes, name }) =>
            bucket.put(name, bytes, {
              httpMetadata: { contentType: 'image/webp' },
            }),
          ),
        )
        const failed = puts.find(put => put.status === 'rejected')
        if (failed) {
          throw failed.reason
        }
        const { results } = await db
          .prepare(`UPDATE item_media SET preview_key = ?2,
            display_key = ?3, original_bytes = ?4, width = coalesce(?5, width),
            height = coalesce(?6, height), variants_at = ?7
            WHERE file_key = ?1 AND variants_at IS NULL RETURNING file_key`)
          .bind(
            key,
            preview ? keys.preview : null,
            display ? keys.display : null,
            originalBytes,
            width ?? null,
            height ?? null,
            Date.now(),
          )
          .all()
        recorded = results.length > 0
      } finally {
        // A rejected put may still have stored its file, and a failed update
        // may have committed, so then both sets are checked.
        await deleteUnusedFiles(
          recorded ? old : [...old, ...files.map(({ name }) => name)],
        )
      }
    },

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
      const selected = JSON.stringify(ids)
      const [files, deleted] = await db.batch<DeletedRow>([
        db
          .prepare(`DELETE FROM item_media WHERE item_id ${IN_JSON}
            RETURNING ${FILE_KEYS}`)
          .bind(selected),
        db
          .prepare(`DELETE FROM items WHERE id ${IN_JSON} RETURNING id`)
          .bind(selected),
        db.prepare(DELETE_ORPHAN_TAGS),
      ])
      await deleteFiles((files?.results ?? []).filter(row => 'file_key' in row))
      return deleted?.results.length ?? 0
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
      // Rows are read again inside the batch, so an item published in the
      // meantime is neither recorded nor deleted, and keeps its files.
      const selected = `SELECT id FROM items WHERE status = 'inbox'
        AND id IN (SELECT json_extract(value, '$.id') FROM json_each(?1))`
      const [, , files, deleted] = await db.batch<DeletedRow>([
        db
          .prepare(`INSERT INTO discards (source_url, content_hash, title,
            source_host, discarded_at)
          SELECT i.source_url, i.content_hash, json_extract(l.value, '$.title'),
            json_extract(l.value, '$.host'), ?2
          FROM json_each(?1) l JOIN items i ON i.id = json_extract(l.value, '$.id')
          WHERE i.status = 'inbox'
            AND (i.source_url IS NOT NULL OR i.content_hash IS NOT NULL)`)
          .bind(labels, Date.now()),
        // No two items or entries share a source, so it finds the new entry.
        db
          .prepare(`INSERT OR IGNORE INTO discard_hashes (discard_id, content_hash)
          SELECT d.id, m.content_hash FROM items i
          JOIN item_media m ON m.item_id = i.id
          JOIN discards d ON d.source_url = i.source_url
            OR d.content_hash = i.content_hash
          WHERE i.id IN (${selected}) AND m.content_hash IS NOT NULL`)
          .bind(labels),
        db
          .prepare(`DELETE FROM item_media WHERE item_id IN (${selected})
            RETURNING ${FILE_KEYS}`)
          .bind(labels),
        db
          .prepare(`DELETE FROM items WHERE id IN (${selected}) RETURNING id`)
          .bind(labels),
        db.prepare(DELETE_ORPHAN_TAGS),
      ])
      await deleteFiles((files?.results ?? []).filter(row => 'file_key' in row))
      return deleted?.results.length ?? 0
    },

    /** The discard entry matching a source URL or any file hash, if any. */
    findDiscard(source: ItemSource): Promise<DiscardEntry | null> {
      if (!(source.sourceUrl || source.contentHashes.length)) {
        return Promise.resolve(null)
      }
      return db
        .prepare(DISCARD_LOOKUP)
        .bind(source.sourceUrl, JSON.stringify(source.contentHashes))
        .first<DiscardEntry>()
    },

    /** Discard entries, newest first, and how many there are in total. */
    async discards(
      limit = DISCARDS_PAGE_SIZE,
    ): Promise<{ count: number; entries: DiscardEntry[] }> {
      const [entries, count] = await db.batch<DiscardEntry | { count: number }>(
        [
          db
            .prepare(
              `${DISCARD_SELECT} ORDER BY discarded_at DESC, id DESC LIMIT ?`,
            )
            .bind(limit),
          db.prepare('SELECT count(*) AS count FROM discards'),
        ],
      )
      const total = count?.results[0]
      return {
        count: total && 'count' in total ? total.count : 0,
        entries: (entries?.results ?? []).filter(row => 'discardedAt' in row),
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
