import { beforeEach, describe, expect, it, vi } from 'vitest'
import { serveMedia } from '@/lib/items/media'
import type { fakeBucket } from '@/test/items'
import {
  addItem,
  createTestStore,
  FAKE_ETAG,
  FAKE_UPLOADED,
} from '@/test/items'

let test: ReturnType<typeof createTestStore>
let db: D1Database
let bucket: ReturnType<typeof fakeBucket>
let pub: string
let inbox: string
let gone: string

const ETAG = `"${FAKE_ETAG}"`
const DAY = 24 * 60 * 60 * 1000
const BEFORE = new Date(FAKE_UPLOADED.getTime() - DAY).toUTCString()
const AFTER = new Date(FAKE_UPLOADED.getTime() + DAY).toUTCString()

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
  test = createTestStore()
  ;({ bucket, db } = test)
  const save = async (status: 'inbox' | 'published') =>
    keyOf((await addItem(test.store, { status, type: 'image' })).image?.url)
  pub = await save('published')
  inbox = await save('inbox')
  gone = await save('published')
  bucket.objects.delete(gone)
  bucket.objects.set(pub, new TextEncoder().encode(`bytes of ${pub}`))
})

describe('serveMedia', () => {
  it('lets browsers keep published files but ask each time, so hiding takes effect', async () => {
    const response = await serve(pub)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(`bytes of ${pub}`)
    expect(response.headers.get('cache-control')).toBe('private, no-cache')
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('etag')).toBe(ETAG)
    expect(response.headers.get('content-security-policy')).toContain('sandbox')
  })

  it.each<[string, Record<string, string>]>([
    ['If-None-Match', { 'if-none-match': ETAG }],
    ['If-Modified-Since', { 'if-modified-since': AFTER }],
    [
      'If-None-Match when If-Match holds',
      { 'if-match': ETAG, 'if-none-match': ETAG },
    ],
    [
      'If-None-Match when If-Unmodified-Since holds',
      { 'if-none-match': ETAG, 'if-unmodified-since': AFTER },
    ],
  ])('answers 304 to %s', async (_, headers) => {
    for (const range of [null, 'bytes=0-4']) {
      // biome-ignore lint/performance/noAwaitInLoops: one request at a time
      const response = await serve(pub, false, {
        ...headers,
        ...(range && { range }),
      })
      expect(response.status).toBe(304)
      expect(await response.text()).toBe('')
      expect(response.headers.get('cache-control')).toBe('private, no-cache')
      expect(response.headers.get('etag')).toBe(ETAG)
    }
  })

  it.each<[string, Record<string, string>]>([
    ['If-Match', { 'if-match': '"old"' }],
    ['If-Unmodified-Since', { 'if-unmodified-since': BEFORE }],
    [
      'If-Match even when If-None-Match matches',
      { 'if-match': '"old"', 'if-none-match': ETAG },
    ],
  ])('answers 412 to a failed %s', async (_, headers) => {
    for (const range of [null, 'bytes=0-4', 'bytes=9999-']) {
      // biome-ignore lint/performance/noAwaitInLoops: one request at a time
      const response = await serve(pub, false, {
        ...headers,
        ...(range && { range }),
      })
      expect(response.status).toBe(412)
      expect(await response.text()).toBe('')
    }
  })

  describe('when the file changes while it answers', () => {
    /** Asks for `pub` and runs `change` right after the first read of it. */
    function serveDuring(
      change: () => unknown,
      headers: Record<string, string>,
    ) {
      const { get } = bucket
      vi.spyOn(bucket, 'get').mockImplementationOnce(async (key, options) => {
        const object = await get(key, options)
        await change()
        return object
      })
      return serve(pub, false, headers)
    }
    const replace = () =>
      bucket.put(pub, new TextEncoder().encode('new bytes'), {
        httpMetadata: { contentType: 'image/webp' },
      })
    const NEW_ETAG = `"${FAKE_ETAG}-2"`

    it.each<[string, Record<string, string>]>([
      ['If-Unmodified-Since', { 'if-unmodified-since': AFTER }],
      ['If-Match', { 'if-match': ETAG }],
      ['If-Match and Range', { 'if-match': ETAG, range: 'bytes=0-4' }],
    ])('answers 404 to %s if it was deleted', async (_, condition) => {
      const response = await serveDuring(() => bucket.delete(pub), {
        ...condition,
        'if-none-match': ETAG,
      })
      expect(response.status).toBe(404)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(response.headers.has('etag')).toBe(false)
    })

    it('answers 412 with the new ETag if the new file fails If-Match', async () => {
      const response = await serveDuring(replace, {
        'if-match': ETAG,
        'if-none-match': ETAG,
      })
      expect(response.status).toBe(412)
      expect(response.headers.get('etag')).toBe(NEW_ETAG)
      expect(response.headers.get('content-type')).toBe('image/webp')
    })

    it.each([
      ['serves the new file if it meets every condition', ETAG, 200],
      [
        'answers 304 if the client has the new file',
        `${ETAG}, ${NEW_ETAG}`,
        304,
      ],
    ])('%s', async (_, noneMatch, status) => {
      const response = await serveDuring(replace, {
        'if-none-match': noneMatch,
        'if-unmodified-since': AFTER,
      })
      expect(response.status).toBe(status)
      expect(response.headers.get('etag')).toBe(NEW_ETAG)
    })

    it('answers 503 if it changes on every read', async () => {
      const { get } = bucket
      const reads = vi.spyOn(bucket, 'get')
      reads.mockImplementation(async (key, options) => {
        const object = await get(key, options)
        // Stops in the end, so that a missing limit fails and does not hang.
        if (reads.mock.calls.length < 50) {
          await replace()
        }
        return object
      })
      const response = await serve(pub, false, {
        'if-modified-since': AFTER,
        'if-unmodified-since': AFTER,
      })
      expect(response.status).toBe(503)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(response.headers.has('etag')).toBe(false)
      expect(reads).toHaveBeenCalledTimes(6)
    })
  })

  it.each<[string, Record<string, string>]>([
    ['If-Match', { 'if-match': ETAG }],
    ['If-Unmodified-Since', { 'if-unmodified-since': AFTER }],
    ['If-Modified-Since', { 'if-modified-since': BEFORE }],
  ])('serves the file when %s holds', async (_, headers) => {
    expect((await serve(pub, false, headers)).status).toBe(200)
    const part = await serve(pub, false, { ...headers, range: 'bytes=0-4' })
    expect(part.status).toBe(206)
  })

  describe.each(['if-match', 'if-none-match'])('with %s', name => {
    /** Serves `pub` and returns what each read asked R2 to check. */
    async function conditionsSent(headers: Record<string, string>) {
      const reads = vi.spyOn(bucket, 'get')
      const response = await serve(pub, false, headers)
      const sent = reads.mock.calls.map(([, options]) =>
        new Headers(
          options?.onlyIf instanceof Headers ? options.onlyIf : undefined,
        ).get(name),
      )
      return { sent, status: response.status }
    }

    it.each([
      ['no quotes', FAKE_ETAG],
      ['no closing quote', `"${FAKE_ETAG}`],
      ['no opening quote', `${FAKE_ETAG}"`],
      ['a lowercase weak prefix', `w/${ETAG}`],
      ['a space inside the quotes', '"fake etag"'],
      ['no comma between two', `${ETAG} "old"`],
      ['one bad member in a list', `${ETAG}, old`],
      ['a wildcard in a list', `*, ${ETAG}`],
    ])('ignores a value with %s', async (_, value) => {
      expect(await conditionsSent({ [name]: value })).toEqual({
        sent: [null],
        status: 200,
      })
      const part = await serve(pub, false, {
        [name]: value,
        range: 'bytes=0-4',
      })
      expect(part.status).toBe(206)
    })

    it.each([
      ['a strong ETag', ETAG],
      ['a weak ETag', `W/${ETAG}`],
      ['an empty ETag', '""'],
      ['a comma inside an ETag', '"a,b"'],
      ['a list', `"old", W/"older",${ETAG}`],
      ['a list with empty members', `, "old",, ${ETAG},`],
      ['the wildcard', '*'],
    ])('passes on %s as it came', async (_, value) => {
      const { sent } = await conditionsSent({ [name]: value })
      expect(sent.length).toBeGreaterThan(0)
      expect(new Set(sent.filter(Boolean))).toEqual(new Set([value]))
    })
  })

  it.each<[string, Record<string, string>, number]>([
    ['If-None-Match', { 'if-match': FAKE_ETAG, 'if-none-match': ETAG }, 304],
    ['If-Match', { 'if-match': '"old"', 'if-none-match': FAKE_ETAG }, 412],
    [
      'If-Unmodified-Since',
      {
        'if-match': FAKE_ETAG,
        'if-none-match': ETAG,
        'if-unmodified-since': BEFORE,
      },
      412,
    ],
    [
      'If-Modified-Since',
      { 'if-modified-since': AFTER, 'if-none-match': FAKE_ETAG },
      304,
    ],
  ])(
    'still checks %s when it ignores a malformed one',
    async (_, headers, status) => {
      expect((await serve(pub, false, headers)).status).toBe(status)
    },
  )

  describe.each([
    ['no value', ''],
    ['only a comma', ','],
    ['only commas and spaces', ', ,\t,'],
  ])('with an ETag list of %s', (_, empty) => {
    /** The ETag conditions of every read, none of which may be an empty list. */
    function etagsRead() {
      const reads = vi.spyOn(bucket, 'get')
      return () =>
        reads.mock.calls.flatMap(([, options]) =>
          [
            ...new Headers(
              options?.onlyIf instanceof Headers ? options.onlyIf : undefined,
            ),
          ].filter(([name]) => name.endsWith('-match')),
        )
    }

    it.each<[string, Record<string, string>]>([
      ['alone', {}],
      ['when If-None-Match matches', { 'if-none-match': ETAG }],
      ['when If-None-Match is empty too', { 'if-none-match': empty }],
      ['when If-Unmodified-Since holds', { 'if-unmodified-since': AFTER }],
    ])('answers 412 to If-Match %s', async (__, others) => {
      const read = etagsRead()
      for (const range of [null, 'bytes=0-4', 'bytes=9999-']) {
        // biome-ignore lint/performance/noAwaitInLoops: one request at a time
        const response = await serve(pub, false, {
          'if-match': empty,
          ...others,
          ...(range && { range }),
        })
        expect(response.status).toBe(412)
        expect(response.headers.get('etag')).toBe(ETAG)
      }
      expect(read().filter(([, value]) => !value.includes('"'))).toEqual([])
    })

    it.each<[string, Record<string, string>, number[]]>([
      ['serves the file', {}, [200, 206, 416]],
      [
        'serves the file whatever If-Modified-Since says',
        { 'if-modified-since': AFTER },
        [200, 206, 416],
      ],
      [
        'still checks If-Unmodified-Since',
        { 'if-modified-since': AFTER, 'if-unmodified-since': BEFORE },
        [412, 412, 412],
      ],
      ['still checks If-Match', { 'if-match': '"old"' }, [412, 412, 412]],
    ])('%s with If-None-Match', async (__, others, statuses) => {
      const read = etagsRead()
      const got: number[] = []
      for (const range of [null, 'bytes=0-4', 'bytes=9999-']) {
        // biome-ignore lint/performance/noAwaitInLoops: one request at a time
        const response = await serve(pub, false, {
          'if-none-match': empty,
          ...others,
          ...(range && { range }),
        })
        got.push(response.status)
      }
      expect(got).toEqual(statuses)
      expect(read().filter(([name]) => name === 'if-none-match')).toEqual([])
    })

    it.each(['if-match', 'if-none-match'])(
      'answers 404 to %s for a missing or hidden file',
      async name => {
        const headers = { [name]: empty }
        expect((await serve(gone, false, headers)).status).toBe(404)
        const reads = vi.spyOn(bucket, 'get')
        expect((await serve(inbox, false, headers)).status).toBe(404)
        expect(reads).not.toHaveBeenCalled()
      },
    )

    it('answers 404 to If-Match if the file is deleted between reads', async () => {
      const { get } = bucket
      vi.spyOn(bucket, 'get').mockImplementationOnce(async (key, options) => {
        const object = await get(key, options)
        await bucket.delete(pub)
        return object
      })
      const response = await serve(pub, false, { 'if-match': empty })
      expect(response.status).toBe(404)
      expect(response.headers.has('etag')).toBe(false)
    })
  })

  it('answers 404 to a copy kept from before the item was hidden', async () => {
    await test.store.setStatus([pub.replace('items/', '')], 'inbox')
    const known = { 'if-none-match': ETAG }
    expect((await serve(pub, false, known)).status).toBe(404)
    const owner = await serve(pub, true, known)
    expect(owner.status).toBe(304)
    expect(owner.headers.get('cache-control')).toBe('private, no-store')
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
      expect(response.headers.get('cache-control')).toBe('private, no-cache')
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
