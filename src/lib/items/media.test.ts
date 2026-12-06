// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { serveMedia } from '@/lib/items/media'
import { addItem, createTestStore } from '@/test/items'

let db: D1Database
let pub: string
let inbox: string
let gone: string

const ETAG = '"abc"'

// Just enough of R2: one stored file per key, honoring If-None-Match.
const bucket = {
  get: (key: string, options?: { onlyIf?: Headers }) => {
    const metadata = {
      httpEtag: ETAG,
      writeHttpMetadata: (headers: Headers) =>
        headers.set('content-type', 'image/png'),
    }
    if (key === gone) {
      return Promise.resolve(null)
    }
    if (options?.onlyIf?.get('if-none-match') === ETAG) {
      return Promise.resolve(metadata)
    }
    return Promise.resolve({ ...metadata, body: `bytes of ${key}` })
  },
} as unknown as R2Bucket

function serve(key: string, isOwner = false, headers?: HeadersInit) {
  return serveMedia({
    bucket,
    db,
    isOwner: () => Promise.resolve(isOwner),
    key,
    request: new Request(`https://taste.test/media/${key}`, { headers }),
  })
}

/** The R2 key of an item's stored image, from its media URL. */
const keyOf = (url: string | undefined) =>
  decodeURIComponent(url?.replace('/media/', '') ?? '')

beforeEach(async () => {
  const test = createTestStore()
  ;({ db } = test)
  const save = async (status: 'inbox' | 'published') =>
    keyOf((await addItem(test.store, { status, type: 'image' })).image?.url)
  pub = await save('published')
  inbox = await save('inbox')
  // Its R2 object is missing.
  gone = await save('published')
})

describe('serveMedia', () => {
  it('serves published files without caching so hiding takes effect', async () => {
    const response = await serve(pub)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(`bytes of ${pub}`)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('etag')).toBe(ETAG)
    expect(response.headers.get('content-security-policy')).toContain('sandbox')
  })

  it('answers a matching If-None-Match with 304', async () => {
    const response = await serve(pub, false, {
      'if-none-match': ETAG,
    })
    expect(response.status).toBe(304)
  })

  it('hides inbox files from visitors', async () => {
    const response = await serve(inbox)
    expect(response.status).toBe(404)
  })

  it('shows inbox files to the owner without caching them', async () => {
    const response = await serve(inbox, true)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  it('does not check the session for published files', async () => {
    const isOwner = vi.fn(() => Promise.resolve(false))
    await serveMedia({
      bucket,
      db,
      isOwner,
      key: pub,
      request: new Request(`https://taste.test/media/${pub}`),
    })
    expect(isOwner).not.toHaveBeenCalled()
  })

  it('serves nothing for unknown keys or missing objects', async () => {
    expect((await serve('items/unknown', true)).status).toBe(404)
    expect((await serve(gone)).status).toBe(404)
    expect((await serve('')).status).toBe(404)
  })
})
