import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { requireOwner } from '@/lib/auth/session'
import { inboxSelectionSchema } from '@/lib/items/edit-input'
import {
  editMemorySchema,
  memoryDraftSchema,
  memoryStatusSchema,
} from '@/lib/memories/model'
import { ownerMemories } from '@/lib/memories/store'

/** Every memory with a status, newest first. */
export const listMemories = createServerFn({ method: 'GET' })
  .middleware([requireOwner])
  .validator((input: unknown) => memoryStatusSchema.parse(input))
  .handler(({ data }) => ownerMemories(env.DB).list(data.status))

/** Adds a memory the owner wrote, published at once. */
export const createMemory = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => memoryDraftSchema.parse(input))
  .handler(({ data }) => ownerMemories(env.DB).save(data, 'manual'))

/** Replaces a memory's text and evidence. */
export const editMemory = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => editMemorySchema.parse(input))
  .handler(({ data: { id, ...draft } }) =>
    ownerMemories(env.DB).edit(id, draft),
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
