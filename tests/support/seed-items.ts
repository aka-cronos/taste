import { randomUUID } from 'node:crypto'
import type { WebApp } from '@e2e-dev/web'
import { executeLocalSql } from './local-sql'

/** An item row to seed. Only `id` is required; the caller removes the item. */
export interface SeedItem {
  /** When it was saved, updated and, if published, published. Default: now. */
  at?: number
  description?: string
  id: string
  /** The cover's R2 key and stored size. Nothing is uploaded to R2. */
  image?: { height: number; key: string; width: number }
  note?: string
  /** Default: `agent` in the inbox, `manual` when published. */
  origin?: 'agent' | 'manual'
  sourceUrl?: string
  /** Default: `published`. */
  status?: 'inbox' | 'published'
  title?: string
  /** Default: `note`. */
  type?: 'image' | 'link' | 'note'
}

const literal = (value: number | string | null | undefined) => {
  if (value === null || value === undefined) {
    return 'NULL'
  }
  return typeof value === 'number'
    ? String(value)
    : `'${value.replaceAll("'", "''")}'`
}

const columnsOf = ({
  at = Date.now(),
  description = '',
  id,
  image,
  note,
  status = 'published',
  origin = status === 'inbox' ? 'agent' : 'manual',
  sourceUrl,
  title,
  type = 'note',
}: SeedItem) => ({
  created_at: at,
  description,
  id,
  image_height: image?.height,
  image_key: image?.key,
  image_width: image?.width,
  note,
  origin,
  // Only published items have a publication date.
  published_at: status === 'published' ? at : null,
  source_url: sourceUrl,
  status,
  title,
  type,
  updated_at: at,
})

/** Inserts items straight into local D1, in one statement. */
export const seedItems = async (app: WebApp, items: readonly SeedItem[]) => {
  const rows = items.map(columnsOf)
  const [first] = rows
  if (!first) {
    return
  }
  const values = rows.map(
    row => `(${Object.values(row).map(literal).join(', ')})`,
  )
  await executeLocalSql(
    app,
    `INSERT INTO items (${Object.keys(first).join(', ')}) VALUES ${values.join(', ')};`,
  )
}

interface InboxItemOptions {
  /** The note text; defaults to the label. A link has none. */
  note?: string
  /** Seeds a link to this URL instead of a note. */
  sourceUrl?: string
}

let inboxClock = Date.now()

/**
 * Seeds an inbox item with `label` as its title and description, newer than
 * the ones seeded before it, and adds its path to `ownedPaths` for cleanup.
 */
export const seedInboxItem = async (
  app: WebApp,
  ownedPaths: string[],
  label: string,
  { note = label, sourceUrl }: InboxItemOptions = {},
) => {
  const id = `inbox-${randomUUID()}`
  inboxClock += 10
  await seedItems(app, [
    {
      at: inboxClock,
      description: label,
      id,
      status: 'inbox',
      title: label,
      ...(sourceUrl ? { sourceUrl, type: 'link' } : { note }),
    },
  ])
  const path = `/items/${id}`
  ownedPaths.push(path)
  return { id, label, path }
}

/** Removes the items and tags whose id or name starts with `prefix`. */
export const removePrefix = (app: WebApp, prefix: string) =>
  executeLocalSql(
    app,
    `DELETE FROM items WHERE id GLOB '${prefix}*';
    DELETE FROM tags WHERE normalized_name GLOB '${prefix}*';`,
  )

/** Creates `tag` and puts it on an item. */
export const tagItem = (app: WebApp, itemId: string, tag: string) =>
  executeLocalSql(
    app,
    `INSERT INTO tags (name, normalized_name) VALUES ('${tag}', '${tag}');
    INSERT INTO item_tags (item_id, tag_id) SELECT '${itemId}', id FROM tags WHERE normalized_name = '${tag}';`,
  )
