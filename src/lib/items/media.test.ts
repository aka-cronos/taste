// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { serveMedia } from '@/lib/items/media'
import { addItem, createTestStore } from '@/test/items'

let db: D1Database
let pub: string
let inbox: string
let gone: string

const ETAG = '"abc"'

// Just enough of R2: one stored file per key, honoring If-None-Match and ranges.
const bucket = {
  get: (
    key: string,
    options?: {
      onlyIf?: Headers
      range?: { length: number; offset: number }
    },
  ) => {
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
    const text = `bytes of ${key}`
    const { length = text.length, offset = 0 } = options?.range ?? {}
    return Promise.resolve({
      ...metadata,
      body: new Response(text.slice(offset, offset + length)).body,
    })
  },
  head: (key: string) =>
    Promise.resolve(
      key === gone ? null : { httpEtag: ETAG, size: `bytes of ${key}`.length },
    ),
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

  describe('with a Range header', () => {
    const range = (value: string, headers: HeadersInit = {}) =>
      serve(pub, false, { ...headers, range: value })

    it.each([
      ['a closed range', 'bytes=0-4', 0, 5],
      ['one byte', 'bytes=2-2', 2, 3],
      ['an open range', 'bytes=9-', 9, undefined],
      ['the end', 'bytes=-6', -6, undefined],
      ['more than there is', 'bytes=3-9999', 3, undefined],
      ['a longer end than the file', 'bytes=-9999', 0, undefined],
    ])('serves %s', async (_, value, from, to) => {
      const whole = `bytes of ${pub}`
      const expected = whole.slice(from, to)
      const start = whole.indexOf(expected)
      const response = await range(value)
      expect(response.status).toBe(206)
      expect(await response.text()).toBe(expected)
      expect(response.headers.get('content-range')).toBe(
        `bytes ${start}-${start + expected.length - 1}/${whole.length}`,
      )
      expect(response.headers.get('content-length')).toBe(
        String(expected.length),
      )
      expect(response.headers.get('accept-ranges')).toBe('bytes')
      expect(response.headers.get('cache-control')).toBe('private, no-store')
    })

    it.each(['bytes=9999-', 'bytes=-0'])('answers 416 to %s', async value => {
      const response = await range(value)
      expect(response.status).toBe(416)
      expect(await response.text()).toBe('')
      expect(response.headers.get('content-range')).toBe(
        `bytes */${`bytes of ${pub}`.length}`,
      )
    })

    it.each(['bytes=0-1,3-4', 'items=0-1', 'bytes=-', 'bytes=5-2', 'junk'])(
      'serves the whole file for %s',
      async value => {
        const response = await range(value)
        expect(response.status).toBe(200)
        expect(await response.text()).toBe(`bytes of ${pub}`)
        expect(response.headers.has('content-range')).toBe(false)
      },
    )

    it('honors If-Range and puts If-None-Match first', async () => {
      const same = await range('bytes=0-4', { 'if-range': ETAG })
      expect(same.status).toBe(206)
      const changed = await range('bytes=0-4', { 'if-range': '"old"' })
      expect(changed.status).toBe(200)
      for (const value of ['bytes=0-4', 'bytes=9999-']) {
        // biome-ignore lint/performance/noAwaitInLoops: one request at a time
        const known = await range(value, { 'if-none-match': ETAG })
        expect(known.status).toBe(304)
      }
    })

    it('keeps inbox files private and missing files missing', async () => {
      const headers = { range: 'bytes=0-1' }
      expect((await serve(inbox, false, headers)).status).toBe(404)
      expect((await serve(inbox, true, headers)).status).toBe(206)
      expect((await serve(gone, false, headers)).status).toBe(404)
    })
  })
})
