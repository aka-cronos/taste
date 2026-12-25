import type { Images } from '@/lib/items/image-variants'
import { settleVariants } from '@/lib/items/image-variants'
import { ownerItems } from '@/lib/items/store'

/** Small, so one request stays well within a Worker's limits. */
const BATCH_SIZE = 10

export interface BackfillResult {
  /** Items with an image that failed; the next run retries it. */
  failed: string[]
  /** Pass back as `?after=` to go on; null once every image was tried. */
  next: string | null
  /** How many images were processed. */
  processed: number
}

interface BackfillOptions {
  bucket: Pick<R2Bucket, 'delete' | 'get' | 'put'>
  db: D1Database
  images: Images
  isOwner: () => Promise<boolean>
  request: Request
}

/**
 * Generates what one batch of images was saved without, variants or a
 * placeholder: they did not exist yet, or the Images binding failed. Owner only, and safe
 * to run again: settled images are never picked up twice.
 *
 * The session cookie also travels with requests from same-site pages, and a
 * raw route gets none of the CSRF checks server functions have, so `Origin`
 * must be this site's.
 */
export async function handleVariantBackfill({
  bucket,
  db,
  images,
  isOwner,
  request,
}: BackfillOptions): Promise<Response> {
  const headers = { 'cache-control': 'no-store' }
  const url = new URL(request.url)
  if (request.headers.get('origin') !== url.origin) {
    return new Response('Send this from the site itself.', {
      headers,
      status: 403,
    })
  }
  if (!(await isOwner())) {
    return new Response('Sign in as the owner to do this.', {
      headers,
      status: 401,
    })
  }
  const items = ownerItems({ bucket, db })
  const after = url.searchParams.get('after') ?? ''
  const pending = await items.pendingImages({ after, limit: BATCH_SIZE })
  const failed = await settleVariants({ bucket, images, items }, pending)
  const result: BackfillResult = {
    failed: [...new Set(failed.map(({ itemId }) => itemId))],
    next: pending.length === BATCH_SIZE ? (pending.at(-1)?.key ?? null) : null,
    processed: pending.length - failed.length,
  }
  return Response.json(result, { headers })
}
