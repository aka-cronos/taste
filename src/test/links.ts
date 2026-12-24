import { fetchPublicUrl } from '@/lib/items/fetch-url'
import { intakeItem } from '@/lib/items/intake'
import { createTestD1 } from '@/test/d1'
import { fakeBucket, fakeImages } from '@/test/items'

/** Saves a link as the owner, through the real public fetcher, in new storage. */
export async function saveLink(sourceUrl: string) {
  const { db } = createTestD1()
  const bucket = fakeBucket()
  const saved = await intakeItem(
    { fetchUrl: fetchPublicUrl, storage: { bucket, db, images: fakeImages() } },
    { by: 'owner', sourceUrl, type: 'link' },
  )
  return { bucket, saved }
}

/** An HTML page response with the given `<head>` content. */
export function page(head: string) {
  return new Response(`<html><head>${head}</head></html>`, {
    headers: { 'content-type': 'text/html' },
  })
}
