import { publicItems } from '@/lib/items/store'

/**
 * Browsers keep files of published items but ask before each use, so hiding
 * an item takes effect at once. They keep nothing of inbox items.
 */
const CACHE_CONTROL = {
  private: 'private, no-store',
  public: 'private, no-cache',
} as const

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

/** The headers that describe a stored file, whatever the status. */
function fileHeaders(object: R2Object, visibility: keyof typeof CACHE_CONTROL) {
  const headers = new Headers()
  object.writeHttpMetadata(headers)
  headers.set('accept-ranges', 'bytes')
  headers.set('etag', object.httpEtag)
  headers.set('cache-control', CACHE_CONTROL[visibility])
  // Stored files come from the web. Never let one run as a page on this
  // origin (an SVG with a script, an HTML file with an image extension).
  headers.set('content-security-policy', "default-src 'none'; sandbox")
  headers.set('x-content-type-options', 'nosniff')
  return headers
}

/** `*`, or a list of ETags, which may have empty members (RFC 9110, 13.1). */
const ETAG_CONDITION =
  /^(?:\*|(?:[\t ]*,)*[\t ]*(?:W\/)?"[!#-~\x80-\xff]*"(?:[\t ]*,(?:[\t ]*(?:W\/)?"[!#-~\x80-\xff]*")?)*)$/u

/** A list with no ETags in it, which is valid too (RFC 9110, 5.6.1.2). */
const EMPTY_LIST = /^[\t ,]*$/u

/** `If-Match` never matches a weak ETag, so this fails for every file. */
const MATCHES_NOTHING = 'W/"none"'

/**
 * The headers R2 checks before it reads a file. R2 throws on a malformed ETag
 * condition, so those are left out, as if the client had not sent them. It
 * throws on an empty list as well, but that one has a meaning: no file is in
 * it, so `If-Match` fails and `If-None-Match` holds, whatever the date header
 * of its pair says.
 */
function conditionsFor(request: Request) {
  const conditions = new Headers(request.headers)
  const match = conditions.get('if-match')
  const noneMatch = conditions.get('if-none-match')
  if (match !== null && EMPTY_LIST.test(match)) {
    conditions.set('if-match', MATCHES_NOTHING)
  } else if (match !== null && !ETAG_CONDITION.test(match)) {
    conditions.delete('if-match')
  }
  if (noneMatch !== null && EMPTY_LIST.test(noneMatch)) {
    conditions.delete('if-none-match')
    conditions.delete('if-modified-since')
  } else if (noneMatch !== null && !ETAG_CONDITION.test(noneMatch)) {
    conditions.delete('if-none-match')
  }
  return conditions
}

/** Headers that ask for the file only if it is still the one the client knows. */
const PRECONDITIONS = ['if-match', 'if-unmodified-since']

/**
 * Why R2 left the body out: 412 when a precondition failed, which HTTP checks
 * first, or 304 when the client's copy is current. R2 does not say which, so
 * this asks it again about the preconditions alone. The file can change in
 * between, so the status comes with the object it is about: null when the file
 * is gone, `changed` when only a new read of everything can tell. The app
 * deletes files but never rewrites a key, so only a direct write to the bucket
 * leads to `changed`.
 */
async function whySkipped(
  bucket: ServeMediaOptions['bucket'],
  key: string,
  conditions: Headers,
  skipped: R2Object,
): Promise<{ object: R2Object; status: 304 | 412 } | 'changed' | null> {
  const onlyIf = new Headers(
    [...conditions].filter(([name]) => PRECONDITIONS.includes(name)),
  )
  if ([...onlyIf].length === 0) {
    return { object: skipped, status: 304 }
  }
  const object = await bucket.get(key, { onlyIf })
  if (!object) {
    return null
  }
  if (!('body' in object)) {
    return { object, status: 412 }
  }
  await object.body.cancel()
  return object.version === skipped.version
    ? { object, status: 304 }
    : 'changed'
}

/**
 * Serves a stored file from R2, whole or the part a `Range` header asks for,
 * which browsers need to play and seek video. Files of published items are
 * public; files of inbox items are visible to the owner only, and a key no
 * item points at is not served at all. A file replaced while this answers makes
 * it start over, up to `restarts` times.
 */
export async function serveMedia(
  options: ServeMediaOptions,
  restarts = 2,
): Promise<Response> {
  const { bucket, db, isOwner, key, request } = options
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
  const conditions = conditionsFor(request)
  const object = await bucket.get(key, {
    onlyIf: conditions,
    ...(cut && cut.part !== 'unsatisfiable' ? { range: cut.part } : {}),
  })
  if (!object) {
    return notFound()
  }

  if (!('body' in object)) {
    const answer = await whySkipped(bucket, key, conditions, object)
    if (answer === 'changed') {
      return restarts > 0
        ? serveMedia(options, restarts - 1)
        : new Response('The file keeps changing', {
            headers: { 'cache-control': 'no-store' },
            status: 503,
          })
    }
    return answer
      ? new Response(null, {
          headers: fileHeaders(answer.object, visibility),
          status: answer.status,
        })
      : notFound()
  }
  const headers = fileHeaders(object, visibility)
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
