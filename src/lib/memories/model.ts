import { z } from 'zod'
import { itemIdSchema } from '@/lib/items/edit-input'
import type { ItemOrigin, ItemStatus } from '@/lib/items/model'

export const MEMORY_TEXT_MAX = 500
export const MEMORY_EVIDENCE_MAX = 5

/** A published memory as agents read it. */
export interface ProfileMemory {
  createdAt: number
  /** Ids of the items that show it, in the order given. */
  evidence: string[]
  id: string
  text: string
}

/** A memory as the owner sees it. Statuses and origins work as for items. */
export interface Memory extends ProfileMemory {
  origin: ItemOrigin
  publishedAt: number | null
  status: ItemStatus
  updatedAt: number
}

export interface TasteProfile {
  /** Published memories, newest first. */
  memories: ProfileMemory[]
  /** Texts the owner discarded last, newest first. */
  notMyTaste: string[]
}

const evidenceSchema = z
  .array(itemIdSchema.shape.id)
  .max(MEMORY_EVIDENCE_MAX, `Use up to ${MEMORY_EVIDENCE_MAX} items.`)
  .transform(ids => [...new Set(ids)])

export const memoryDraftSchema = z.strictObject({
  evidence: evidenceSchema.default([]),
  text: z
    .string()
    .trim()
    .min(1, 'Enter a text.')
    .max(MEMORY_TEXT_MAX, `Use ${MEMORY_TEXT_MAX} characters or fewer.`),
})
export type MemoryDraft = z.output<typeof memoryDraftSchema>

/** An edit replaces the text and the evidence, so it must give both. */
export const editMemorySchema = memoryDraftSchema.extend({
  evidence: evidenceSchema,
  id: itemIdSchema.shape.id,
})

export const memoryStatusSchema = z.object({
  status: z.enum(['inbox', 'published']),
})
