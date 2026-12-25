import { z } from 'zod'
import {
  creditUrlSchema,
  itemTagsSchema,
  itemTextSchema,
} from '@/lib/items/intake-schema'
import type { OwnerItem } from '@/lib/items/model'
import { normalizeTagName } from '@/lib/items/model'

export const itemIdSchema = z.object({ id: z.string().min(1).max(200) })
export const editItemSchema = itemIdSchema.extend({
  creditAuthor: itemTextSchema,
  creditUrl: creditUrlSchema,
  description: itemTextSchema,
  note: itemTextSchema,
  tags: itemTagsSchema.transform(tags => [
    ...new Set(tags.map(normalizeTagName).filter(Boolean)),
  ]),
  title: itemTextSchema,
})
export const visibilitySchema = itemIdSchema.extend({
  status: z.enum(['inbox', 'published']),
})
export type EditItemInput = z.infer<typeof editItemSchema>
/** The item editor's form values. */
export interface ItemEditorData extends EditItemInput {
  status: 'inbox' | 'published'
}

/** The editor's starting values for an item; empty text stands for none. */
export function editorValues(item: OwnerItem): ItemEditorData {
  return {
    creditAuthor: item.creditAuthor ?? '',
    creditUrl: item.creditUrl ?? '',
    description: item.description,
    id: item.id,
    note: item.note ?? '',
    status: item.status,
    tags: item.tags,
    title: item.title ?? '',
  }
}

/** The most inbox entries one action takes. */
export const INBOX_SELECTION_MAX = 100

/** Inbox items to publish or discard at once. */
export const inboxSelectionSchema = z.object({
  ids: z
    .array(itemIdSchema.shape.id)
    .min(1)
    .max(INBOX_SELECTION_MAX)
    .transform(ids => [...new Set(ids)]),
})
export type InboxSelection = z.infer<typeof inboxSelectionSchema>

/** A discard entry to forget. */
export const discardIdSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
})
