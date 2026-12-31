import { expect, it, vi } from 'vitest'
import { ownerCollections } from '@/lib/collections/store'
import { publicItems } from '@/lib/items/store'
import { createTestStore } from '@/test/items'

/*
 * How SQLite reads the tables for the lists and counts the app runs most, so a
 * query that loses its index fails here. The plans depend on the SQL and the
 * schema alone, because nothing runs `ANALYZE`, which would make them depend on
 * the rows too. What triggers read is not in them:
 * `src/test/isolate/search-index.test.ts` counts it.
 */

const COSTLY_STEP = /^SCAN |TEMP B-TREE/u

const { db, sqlite, store } = createTestStore()
const collections = ownerCollections(db)
const visitor = publicItems(db)

/** The plans of the statements that `run` prepares. */
async function planOf(run: () => Promise<unknown>) {
  const prepare = vi.spyOn(db, 'prepare')
  await run()
  const statements = prepare.mock.calls.map(([sql]) => sql)
  prepare.mockRestore()
  return statements.flatMap(sql =>
    sqlite
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all()
      .map(({ detail }) => String(detail)),
  )
}

const cursor = '5.a'
const tags = ['a', 'b']
const COVER = 'SEARCH ci USING COVERING INDEX collection_items_added'
const TAG = [
  'SEARCH t USING COVERING INDEX sqlite_autoindex_tags_1 (normalized_name=?)',
  'SEARCH it USING PRIMARY KEY (item_id=? AND tag_id=?)',
]
/** The list of tags to filter by, and the items a search found. */
const TAG_LIST = 'SCAN wanted VIRTUAL TABLE INDEX 1:'
const MATCHES = 'SCAN items_fts VIRTUAL TABLE INDEX 0:M5'
const SORT = 'USE TEMP B-TREE FOR ORDER BY'
/** Only orders the files of one item. */
const SORT_FILES = 'USE TEMP B-TREE FOR LAST TERM OF ORDER BY'

interface Plan {
  /** Every step that reads a whole table or sorts, in order. */
  costly?: string[]
  run: () => Promise<unknown>
  /** Steps the plan must have. */
  uses: string[]
}

const PLANS: Record<string, Plan> = {
  'a collection with its cover': {
    // The last one collects the names of its tags.
    costly: [SORT_FILES, 'USE TEMP B-TREE FOR DISTINCT'],
    run: () => collections.get('a'),
    uses: [`${COVER} (collection_id=?)`],
  },
  'collections with their covers': {
    costly: ['SCAN c', SORT_FILES, SORT],
    run: () => collections.list(),
    uses: [`${COVER} (collection_id=?)`],
  },
  'items of a collection, newest first': {
    run: () => collections.items('a'),
    uses: [`${COVER} (collection_id=?)`],
  },
  'items of a collection, next page of the oldest': {
    run: () => collections.items('a', { cursor, sort: 'oldest' }),
    uses: [`${COVER} (collection_id=? AND (added_at,item_id)>(?,?))`],
  },
  'items of a collection, next page of the newest': {
    run: () => collections.items('a', { cursor }),
    uses: [`${COVER} (collection_id=? AND (added_at,item_id)<(?,?))`],
  },
  'items to review': {
    costly: [SORT],
    run: () => store.list({ order: 'saved', status: 'inbox' }),
    uses: ['SEARCH i USING INDEX items_status_published (status=?)'],
  },
  'items in any status': {
    // Reads the index in order and stops when the page is full.
    costly: ['SCAN i USING INDEX items_activity'],
    run: () => store.list(),
    uses: [],
  },
  'items in any status, next page with filters': {
    costly: [TAG_LIST],
    run: () => store.list({ cursor, tags, type: 'image' }),
    uses: ['SEARCH i USING INDEX items_activity (<expr><?)', ...TAG],
  },
  'items in any status that match a search': {
    costly: [MATCHES, SORT],
    run: () => store.list({ cursor, q: 'a' }),
    uses: ['SEARCH i USING INDEX sqlite_autoindex_items_1 (id=?)'],
  },
  'pending images of every item': {
    run: () => store.pendingImages({ after: 'a', limit: 10 }),
    uses: ['SEARCH m USING INDEX item_media_pending (file_key>?)'],
  },
  'pending images of one item': {
    costly: [SORT],
    run: () => store.pendingImages({ itemId: 'a', limit: 10 }),
    uses: ['SEARCH m USING INDEX sqlite_autoindex_item_media_4 (item_id=?)'],
  },
  'published items': {
    run: () => visitor.list(),
    uses: ['SEARCH i USING INDEX items_status_published (status=?)'],
  },
  'published items, next page with tags': {
    costly: [TAG_LIST],
    run: () => visitor.list({ cursor, tags }),
    uses: [
      'SEARCH i USING INDEX items_status_published (status=? AND (published_at,id)<(?,?))',
      ...TAG,
    ],
  },
  'the inbox count': {
    run: () => store.count('inbox'),
    uses: [
      'SEARCH items USING COVERING INDEX items_status_published (status=?)',
    ],
  },
}

it.each(Object.entries(PLANS))(
  'reads %s through its indexes',
  async (_, { costly = [], run, uses }) => {
    const plan = await planOf(run)
    expect(plan).toEqual(expect.arrayContaining(uses))
    expect(plan.filter(step => COSTLY_STEP.test(step))).toEqual(costly)
  },
)
