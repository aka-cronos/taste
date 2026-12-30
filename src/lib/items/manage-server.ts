import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { requireOwner } from '@/lib/auth/session'
import {
  editItemSchema,
  itemIdSchema,
  visibilitySchema,
} from '@/lib/items/edit-input'
import { ownerItems } from '@/lib/items/store'

const store = () => ownerItems({ bucket: env.BUCKET, db: env.DB })

/** An item in any status, as the owner sees it, or null. */
export const getOwnerItem = createServerFn({ method: 'GET' })
  .middleware([requireOwner])
  .validator(itemIdSchema)
  .handler(({ data }) => store().get(data.id))

/** Every tag in use, for the editor and the add form. */
export const getOwnerTags = createServerFn({ method: 'GET' })
  .middleware([requireOwner])
  .handler(async () => (await store().tags()).map(tag => tag.name))

/** Saves edits. Returns the item as stored, or null when it is gone. */
export const saveItemEdits = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator(editItemSchema)
  .handler(({ data: { id, ...changes } }) => store().update(id, changes))

export const changeItemVisibility = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator(visibilitySchema)
  .handler(async ({ data }) => {
    await store().setStatus([data.id], data.status)
  })

export const permanentlyDeleteItem = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator(itemIdSchema)
  .handler(async ({ data }) => {
    await store().remove([data.id])
  })
