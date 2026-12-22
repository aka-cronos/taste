import { publicItems } from '@/lib/items/store'

const PRIVATE_CACHE = 'private, no-store'

interface ServeMediaOptions {
  bucket: Pick<R2Bucket, 'get' | 'head'>
  db: D1Database
  /** Checked only for inbox files, so public requests skip the session. */
  isOwner: () => Promise<boolean>
  key: string
  request: Request
}

function notFound() {
  return new Response('Not found', {
    headers: { 'cache-control': 'no-store' },
    status: 404,
  })
}

const RANGE = /^bytes=(?<start>\d*)-(?<end>\d*)$/u

/**
 * The part of a file a `Range` header asks for. Null means the whole file:
 * there is no header, or it is one a server may ignore (another unit, several
 * ranges, a malformed one).
 */
function requestedPart(
  range: string | null,
  size: number,
): { length: number; offset: number } | 'unsatisfiable' | null {
  const { end = '', start = '' } = RANGE.exec(range ?? '')?.groups ?? {}
  if (!(start || end) || (start && end && Number(end) < Number(start))) {
    return null
  }
  const offset = start ? Number(start) : Math.max(0, size - Number(end))
  const last = start && end ? Math.min(Number(end), size - 1) : size - 1
  return offset > last ? 'unsatisfiable' : { length: last - offset + 1, offset }
}

/** The part to serve and the size it is cut from, or null for all of it. */
async function partToServe(
  bucket: ServeMediaOptions['bucket'],
  key: string,
  headers: Headers,
) {
  const range = headers.get('range')
  const stored = range ? await bucket.head(key) : null
  const ifRange = headers.get('if-range')
  // `If-Range` asks for the whole file when the client's copy is not this one.
  if (!stored || (ifRange && ifRange !== stored.httpEtag)) {
    return null
  }
  const part = requestedPart(range, stored.size)
  return part && { part, size: stored.size }
}

/**
 * Serves a stored file from R2, whole or the part a `Range` header asks for,
 * which browsers need to play and seek video. Files of published items are
 * public; files of inbox items are visible to the owner only, and a key no
 * item points at is not served at all.
 */
export async function serveMedia({
  bucket,
  db,
  isOwner,
  key,
  request,
}: ServeMediaOptions) {
  const visibility = key
    ? await publicItems(db).mediaVisibility(key)
    : 'missing'
  if (
    visibility === 'missing' ||
    (visibility === 'private' && !(await isOwner()))
  ) {
    return notFound()
  }
  const cut = await partToServe(bucket, key, request.headers)
  const object = await bucket.get(key, {
    onlyIf: request.headers,
    ...(cut && cut.part !== 'unsatisfiable' ? { range: cut.part } : {}),
  })
  if (!object) {
    return notFound()
  }

  const headers = new Headers()
  object.writeHttpMetadata(headers)
  headers.set('accept-ranges', 'bytes')
  headers.set('etag', object.httpEtag)
  headers.set('cache-control', PRIVATE_CACHE)
  // Stored files come from the web. Never let one run as a page on this
  // origin (an SVG with a script, an HTML file with an image extension).
  headers.set('content-security-policy', "default-src 'none'; sandbox")
  headers.set('x-content-type-options', 'nosniff')

  if (!('body' in object)) {
    // The client's copy matches (If-None-Match), so R2 skipped the body.
    return new Response(null, { headers, status: 304 })
  }
  if (!cut) {
    return new Response(object.body, { headers })
  }
  if (cut.part === 'unsatisfiable') {
    await object.body.cancel()
    headers.set('content-range', `bytes */${cut.size}`)
    return new Response(null, { headers, status: 416 })
  }
  const { length, offset } = cut.part
  headers.set('content-length', String(length))
  headers.set(
    'content-range',
    `bytes ${offset}-${offset + length - 1}/${cut.size}`,
  )
  return new Response(object.body, { headers, status: 206 })
}
