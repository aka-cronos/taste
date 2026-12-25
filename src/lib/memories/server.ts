import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { requireOwner } from '@/lib/auth/session'
import { inboxSelectionSchema } from '@/lib/items/edit-input'
import type { Memory, MemoryFieldErrors } from '@/lib/memories/model'
import {
  editMemorySchema,
  memoryDraftSchema,
  memoryStatusSchema,
} from '@/lib/memories/model'
import { MemoryError, ownerMemories } from '@/lib/memories/store'

/** The saved memory, or what to correct in it. Other errors are thrown. */
async function saved(
  write: Promise<Memory>,
): Promise<Memory | { fieldErrors: MemoryFieldErrors }> {
  try {
    return await write
  } catch (error) {
    if (error instanceof MemoryError) {
      return { fieldErrors: { [error.field]: error.message } }
    }
    throw error
  }
}

/** Every memory with a status, newest first. */
export const listMemories = createServerFn({ method: 'GET' })
  .middleware([requireOwner])
  .validator((input: unknown) => memoryStatusSchema.parse(input))
  .handler(({ data }) => ownerMemories(env.DB).list(data.status))

/** The items that are evidence of the memories with a status, once each. */
export const listMemoryEvidence = createServerFn({ method: 'GET' })
  .middleware([requireOwner])
  .validator((input: unknown) => memoryStatusSchema.parse(input))
  .handler(({ data }) => ownerMemories(env.DB).evidence(data.status))

/** Adds a memory the owner wrote, published at once. */
export const createMemory = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => memoryDraftSchema.parse(input))
  .handler(({ data }) => saved(ownerMemories(env.DB).save(data, 'manual')))

/** Replaces a memory's text and evidence. */
export const editMemory = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => editMemorySchema.parse(input))
  .handler(({ data: { id, ...draft } }) =>
    saved(ownerMemories(env.DB).edit(id, draft)),
  )

/** Publishes inbox memories. Returns how many were published. */
export const publishMemories = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => inboxSelectionSchema.parse(input))
  .handler(({ data }) => ownerMemories(env.DB).publish(data.ids))

/**
 * Discards inbox memories, so agents cannot propose them again. Returns how
 * many were discarded.
 */
export const discardMemories = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => inboxSelectionSchema.parse(input))
  .handler(({ data }) => ownerMemories(env.DB).discard(data.ids))

/** Deletes memories in any status. Returns how many were deleted. */
export const deleteMemories = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => inboxSelectionSchema.parse(input))
  .handler(({ data }) => ownerMemories(env.DB).remove(data.ids))
