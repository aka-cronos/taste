import type { Browser } from '@e2e-dev/web'
import { z } from 'zod'

/** Stops a cursor that never ends; far above any local database. */
const MAX_BACKFILL_BATCHES = 50

const batchSchema = z.object({
  failed: z.array(z.string()),
  next: z.string().nullable(),
  processed: z.number(),
})

/**
 * Runs one batch of the image backfill as the signed-in owner, from the page
 * the browser is on. Without a cursor it starts from the first unsettled image.
 *
 * Settled images are never picked up again. A flow in another file may be
 * between saving an image and settling it, so to assert that nothing is left,
 * poll this until it is so.
 */
export async function runBackfillBatch(browser: Browser, after = '') {
  const text = await browser.evaluate(async cursor => {
    const response = await fetch(
      `/api/image-variants?after=${encodeURIComponent(cursor)}`,
      { method: 'POST' },
    )
    if (!response.ok) {
      throw new Error(`Backfill returned HTTP ${response.status}`)
    }
    return await response.text()
  }, after)
  return batchSchema.parse(JSON.parse(text))
}

/**
 * Runs the whole backfill. The local database may hold other unsettled images,
 * and each request settles one batch, so this follows `next` until every image
 * was tried. `next` is null unless it hit the limit of batches.
 */
export async function runBackfill(browser: Browser) {
  const failed: string[] = []
  let processed = 0
  let next: string | null = ''
  for (
    let batch = 0;
    next !== null && batch < MAX_BACKFILL_BATCHES;
    batch += 1
  ) {
    // biome-ignore lint/performance/noAwaitInLoops: each batch starts from the cursor the previous one returned
    const { next: following, ...run } = await runBackfillBatch(browser, next)
    failed.push(...run.failed)
    processed += run.processed
    next = following
  }
  return { failed, next, processed }
}
