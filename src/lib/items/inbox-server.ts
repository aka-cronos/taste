import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { requireOwner } from '@/lib/auth/session'
import { discardIdSchema, inboxSelectionSchema } from '@/lib/items/edit-input'
import { INBOX_PAGE_SIZE, ownerItems } from '@/lib/items/store'

const store = () => ownerItems({ bucket: env.BUCKET, db: env.DB })

/** The inbox items to review and how many wait in total. */
export const getInbox = createServerFn({ method: 'GET' })
  .middleware([requireOwner])
  .handler(async () => {
    const items = store()
    const [page, count] = await Promise.all([
      items.list({ limit: INBOX_PAGE_SIZE, order: 'saved', status: 'inbox' }),
      items.count('inbox'),
    ])
    return { count, items: page.items }
  })

/** How many items wait in the inbox, for the header badge. */
export const getInboxCount = createServerFn({ method: 'GET' })
  .middleware([requireOwner])
  .handler(() => store().count('inbox'))

/** Publishes inbox items. Returns how many were published. */
export const publishInbox = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => inboxSelectionSchema.parse(input))
  .handler(({ data }) => store().setStatus(data.ids, 'published'))

/** Discards inbox items. Returns how many were discarded. */
export const discardInbox = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => inboxSelectionSchema.parse(input))
  .handler(({ data }) => store().discard(data.ids))

/**
 * Deletes items without remembering them, unlike discarding. Returns how
 * many were deleted.
 */
export const deleteInbox = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => inboxSelectionSchema.parse(input))
  .handler(({ data }) => store().remove(data.ids))

/** What the owner discarded, newest first, and how many entries in total. */
export const getDiscarded = createServerFn({ method: 'GET' })
  .middleware([requireOwner])
  .handler(() => store().discards())

/** Forgets a discard entry, so agents can save that source again. */
export const forgetDiscarded = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => discardIdSchema.parse(input))
  .handler(({ data }) => store().forget(data.id))
