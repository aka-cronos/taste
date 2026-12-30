import '@tanstack/react-start/server-only'
import { z } from 'zod'
import type { ItemOrigin, ItemStatus, ItemSummary } from '@/lib/items/model'
import { itemSummary, normalizeText } from '@/lib/items/model'
import type { ItemRow } from '@/lib/items/read'
import { selectItems, toGalleryItem } from '@/lib/items/read'
import type {
  Memory,
  MemoryDraft,
  ProfileMemory,
  TasteProfile,
} from '@/lib/memories/model'

/**
 * The Memory store: every read and write of memories, their evidence and
 * their discards in D1. Two memories with the same normalized text are the
 * same memory. A published memory never shares its text with a discard; an
 * inbox memory the owner edited can, until they publish or discard it.
 *
 * Memories are private, so only owner-only code and the owner's agents may
 * call it.
 */

const NOT_MY_TASTE_MAX = 20

/** Why a memory cannot be written, in words for the owner and their agents. */
export class MemoryError extends Error {
  override name = 'MemoryError'
  /** The part of the draft to correct. */
  readonly field: keyof MemoryDraft

  constructor(message: string, field: keyof MemoryDraft = 'text') {
    super(message)
    this.field = field
  }
}

/** A JSON array of item ids, as SQLite builds it. */
const itemIdsSchema = z.array(z.string())

type MemoryRow = Omit<Memory, 'evidence'> & { evidence: string }

const SELECT = `SELECT m.id, m.text, m.origin, m.status,
  m.created_at AS createdAt, m.updated_at AS updatedAt,
  m.published_at AS publishedAt,
  (SELECT json_group_array(item_id) FROM (
    SELECT item_id FROM memory_evidence
    WHERE memory_id = m.id ORDER BY position
  )) AS evidence
  FROM memories m`
const BY_STATUS = `${SELECT} WHERE m.status = ?
  ORDER BY coalesce(m.published_at, m.created_at) DESC, m.id DESC`

function toMemory(row: MemoryRow): Memory {
  return { ...row, evidence: itemIdsSchema.parse(JSON.parse(row.evidence)) }
}

function toProfileMemory({
  createdAt,
  evidence,
  id,
  text,
}: Memory): ProfileMemory {
  return { createdAt, evidence, id, text }
}

// Every statement of a write takes the same parameters: ?1 memory id,
// ?2 normalized text, ?3 evidence as JSON, ?4 whether a discard blocks it.
const MISSING_EVIDENCE = `SELECT value FROM json_each(?3)
  WHERE value NOT IN (SELECT id FROM items)`
const SAME_TEXT =
  'SELECT status FROM memories WHERE normalized_text = ?2 AND id <> ?1'
const DISCARDED =
  '?4 = 1 AND EXISTS (SELECT 1 FROM memory_discards WHERE normalized_text = ?2)'
const EXISTING = 'EXISTS (SELECT 1 FROM memories WHERE id = ?1)'

const BLOCKERS = `SELECT ${EXISTING} AS existing, ${DISCARDED} AS discarded,
  (${SAME_TEXT}) AS duplicate,
  (SELECT json_group_array(value) FROM (${MISSING_EVIDENCE})) AS missing`
/** Holds, or not, through the whole batch: no step of a write changes it. */
const ALLOWED = `NOT EXISTS (${MISSING_EVIDENCE})
  AND NOT EXISTS (${SAME_TEXT}) AND NOT (${DISCARDED})`

interface Blockers {
  discarded: number
  duplicate: ItemStatus | null
  existing: number
  missing: string
}

function errorFor({ discarded, duplicate, missing }: Blockers) {
  if (discarded) {
    return new MemoryError(
      'The owner discarded this memory: it is not their taste. Do not propose it again.',
    )
  }
  if (duplicate) {
    return new MemoryError(
      duplicate === 'inbox'
        ? 'This memory is already waiting in the inbox.'
        : 'This memory is already in the taste profile.',
    )
  }
  const ids = itemIdsSchema.parse(JSON.parse(missing))
  return ids.length > 0
    ? new MemoryError(
        `These evidence items do not exist: ${ids.join(', ')}.`,
        'evidence',
      )
    : null
}

const SELECTED = 'id IN (SELECT value FROM json_each(?1))'
const INBOX_SELECTED = `FROM memories WHERE status = 'inbox' AND ${SELECTED}`

/** Reads and writes of the owner's memories. */
export function ownerMemories(db: D1Database) {
  /**
   * Runs the statement that writes the memory's row, then replaces its
   * evidence and, when the memory is published, forgets a discard of its
   * text. One batch checks and writes, so concurrent writes, discards and item
   * deletions cannot get in between.
   */
  async function write(
    id: string,
    { evidence, text }: MemoryDraft,
    row: { sql: string; values: unknown[] },
    { isNew, rejectDiscarded }: { isNew: boolean; rejectDiscarded: boolean },
  ): Promise<Memory> {
    const params = [
      id,
      normalizeText(text),
      JSON.stringify(evidence),
      rejectDiscarded ? 1 : 0,
    ]
    const allowed = (sql: string) =>
      db.prepare(`${sql} AND ${ALLOWED}`).bind(...params)
    const results = await db.batch<Blockers | MemoryRow>([
      db.prepare(BLOCKERS).bind(...params),
      db
        .prepare(`${row.sql} AND ${ALLOWED}`)
        .bind(...params, text, Date.now(), ...row.values),
      allowed(`DELETE FROM memory_discards
        WHERE normalized_text = ?2 AND EXISTS (
          SELECT 1 FROM memories WHERE id = ?1 AND status = 'published'
        )`),
      allowed('DELETE FROM memory_evidence WHERE memory_id = ?1'),
      allowed(`INSERT INTO memory_evidence (memory_id, item_id, position)
        SELECT ?1, value, key FROM json_each(?3) WHERE ${EXISTING}`),
      db.prepare(`${SELECT} WHERE m.id = ?`).bind(id),
    ])
    const blockers = results[0]?.results[0]
    if (!(blockers && 'missing' in blockers)) {
      throw new Error('The memory could not be checked.')
    }
    if (!(isNew || blockers.existing)) {
      throw new MemoryError('This memory no longer exists.')
    }
    const error = errorFor(blockers)
    if (error) {
      throw error
    }
    const saved = results.at(-1)?.results[0]
    if (!(saved && 'evidence' in saved)) {
      throw new Error('The memory could not be saved.')
    }
    return toMemory(saved)
  }

  return {
    /** Every memory with the status, newest first. */
    async list(status: ItemStatus): Promise<Memory[]> {
      const { results } = await db
        .prepare(BY_STATUS)
        .bind(status)
        .all<MemoryRow>()
      return results.map(toMemory)
    },

    /** Every item that is evidence of a memory with the status, once each. */
    async evidence(status: ItemStatus): Promise<ItemSummary[]> {
      const { results } = await db
        .prepare(`${selectItems()} WHERE i.id IN (
          SELECT e.item_id FROM memory_evidence e
          JOIN memories m ON m.id = e.memory_id WHERE m.status = ?)`)
        .bind(status)
        .all<ItemRow>()
      return results.map(row => itemSummary(toGalleryItem(row)))
    },

    /** How many memories have the status. */
    async count(status: ItemStatus): Promise<number> {
      return (
        (await db
          .prepare('SELECT count(*) AS count FROM memories WHERE status = ?')
          .bind(status)
          .first<number>('count')) ?? 0
      )
    },

    /** What agents read before curating: published memories and discards. */
    async profile(): Promise<TasteProfile> {
      const [published, discards] = await db.batch<
        MemoryRow | { text: string }
      >([
        db.prepare(BY_STATUS).bind('published'),
        db
          .prepare(`SELECT text FROM memory_discards
            ORDER BY discarded_at DESC, id DESC LIMIT ?`)
          .bind(NOT_MY_TASTE_MAX),
      ])
      return {
        memories: (published?.results ?? [])
          .filter(row => 'evidence' in row)
          .map(toMemory)
          .map(toProfileMemory),
        notMyTaste: (discards?.results ?? []).map(({ text }) => text),
      }
    },

    /**
     * Saves a new memory. An agent's waits in the inbox, and is rejected when
     * the owner discarded its text. The owner's is published, and removes the
     * discard. Throws a MemoryError when it cannot be saved.
     */
    save(draft: MemoryDraft, origin: ItemOrigin): Promise<Memory> {
      const byAgent = origin === 'agent'
      return write(
        crypto.randomUUID(),
        draft,
        {
          sql: `INSERT INTO memories (id, normalized_text, text, origin, status,
              created_at, updated_at, published_at)
            SELECT ?1, ?2, ?5, ?7, ?8, ?6, ?6,
              CASE ?8 WHEN 'published' THEN ?6 END
            WHERE true`,
          values: [origin, byAgent ? 'inbox' : 'published'],
        },
        { isNew: true, rejectDiscarded: byAgent },
      )
    },

    /**
     * Replaces a memory's text and evidence, for the owner; its status stays.
     * Only a published memory removes a discard of its new text. Throws a
     * MemoryError when it cannot be changed.
     */
    edit(id: string, draft: MemoryDraft): Promise<Memory> {
      return write(
        id,
        draft,
        {
          sql: `UPDATE memories SET text = ?5, normalized_text = ?2,
            updated_at = ?6 WHERE id = ?1`,
          values: [],
        },
        { isNew: false, rejectDiscarded: false },
      )
    },

    /**
     * Publishes inbox memories and removes the discards of their texts.
     * Returns how many were published.
     */
    async publish(ids: readonly string[]): Promise<number> {
      const json = JSON.stringify(ids)
      const [, published] = await db.batch([
        db
          .prepare(`DELETE FROM memory_discards WHERE normalized_text IN (
            SELECT normalized_text ${INBOX_SELECTED})`)
          .bind(json),
        db
          .prepare(`UPDATE memories SET status = 'published', updated_at = ?2,
            published_at = ?2 WHERE status = 'inbox' AND ${SELECTED}
            RETURNING id`)
          .bind(json, Date.now()),
      ])
      return published?.results.length ?? 0
    },

    /**
     * Deletes inbox memories and remembers their texts, so agents cannot
     * propose them again. Published memories are skipped. Returns how many
     * were discarded.
     */
    async discard(ids: readonly string[]): Promise<number> {
      const json = JSON.stringify(ids)
      const [, deleted] = await db.batch([
        db
          .prepare(`INSERT INTO memory_discards
              (text, normalized_text, discarded_at)
            SELECT text, normalized_text, ?2 ${INBOX_SELECTED}
            ON CONFLICT (normalized_text) DO UPDATE
            SET text = excluded.text, discarded_at = excluded.discarded_at`)
          .bind(json, Date.now()),
        db.prepare(`DELETE ${INBOX_SELECTED} RETURNING id`).bind(json),
      ])
      return deleted?.results.length ?? 0
    },

    /**
     * Deletes memories in any status and remembers nothing. Returns how many
     * were deleted.
     */
    async remove(ids: readonly string[]): Promise<number> {
      const { results } = await db
        .prepare(`DELETE FROM memories WHERE ${SELECTED} RETURNING id`)
        .bind(JSON.stringify(ids))
        .all()
      return results.length
    },
  }
}
