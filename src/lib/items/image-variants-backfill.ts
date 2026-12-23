import type { Images } from '@/lib/items/image-variants'
import { createImageVariants } from '@/lib/items/image-variants'
import { ownerItems } from '@/lib/items/store'

/** Small, so one request stays well within a Worker's limits. */
const BATCH_SIZE = 10

export interface BackfillResult {
  /** Items whose image could not be processed; the next run retries them. */
  failed: string[]
  /** Pass back as `?after=` to go on; null once every item was tried. */
  next: string | null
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
 * Generates the variants of one batch of images saved without them: before
 * variants existed, or while the Images binding failed. Owner only, and safe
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
  const pending = await items.withoutVariants(after, BATCH_SIZE)
  const failed: string[] = []
  for (const { id, key } of pending) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: each image is held in memory with its variants, so take one at a time
      const object = await bucket.get(key)
      if (!object) {
        throw new Error('The original is missing from R2.')
      }
      const variants = await createImageVariants(images, {
        bytes: await object.arrayBuffer(),
        contentType: object.httpMetadata?.contentType,
      })
      await items.addVariants(id, variants)
    } catch (error) {
      console.error('Image variant backfill failed:', id, error)
      failed.push(id)
    }
  }
  const result: BackfillResult = {
    failed,
    next: pending.length === BATCH_SIZE ? (pending.at(-1)?.id ?? null) : null,
    processed: pending.length - failed.length,
  }
  return Response.json(result, { headers })
}
