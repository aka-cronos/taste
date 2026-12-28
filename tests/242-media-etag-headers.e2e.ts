import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { ownedTest } from './support/owned'
import { publishImage } from './support/publish-image'

describe('Media ETag preconditions', { session: 'owner' }, () => {
  ownedTest(
    'valid If-Match and If-None-Match headers return 200, 206, 304, and 412',
    async ({ app, browser, screen, ownedPaths }) => {
      const fixtures = { app, browser, screen }
      const path = await publishImage(
        fixtures,
        `ETag conditional media ${randomUUID()}`,
        {
          height: 120,
          width: 180,
        },
      )
      ownedPaths.push(path)

      const url = new URL(path.replace('/items/', '/media/items/'), app.baseUrl)
      const original = await fetch(url)
      const etag = original.headers.get('etag') ?? ''
      const cacheControl = original.headers.get('cache-control') ?? ''
      const bodySize = (await original.arrayBuffer()).byteLength

      expect(original.status).toBe(200)
      expect(etag).toBeTruthy()
      expect(cacheControl).toBe('private, no-cache')
      expect(bodySize).toBeGreaterThan(10)

      const cases: {
        headers: Record<string, string>
        ranged: number
        whole: number
      }[] = [
        { headers: { 'if-none-match': etag }, ranged: 304, whole: 304 },
        { headers: { 'if-none-match': `W/${etag}` }, ranged: 304, whole: 304 },
        {
          headers: { 'if-none-match': `"other", ${etag}` },
          ranged: 304,
          whole: 304,
        },
        {
          headers: { 'if-none-match': `, "other",, ${etag},` },
          ranged: 304,
          whole: 304,
        },
        { headers: { 'if-none-match': '*' }, ranged: 304, whole: 304 },
        { headers: { 'if-none-match': '"other"' }, ranged: 206, whole: 200 },
        { headers: { 'if-match': etag }, ranged: 206, whole: 200 },
        {
          headers: { 'if-match': `"other", ${etag}` },
          ranged: 206,
          whole: 200,
        },
        { headers: { 'if-match': '*' }, ranged: 206, whole: 200 },
        { headers: { 'if-match': `W/${etag}` }, ranged: 412, whole: 412 },
        { headers: { 'if-match': '"other"' }, ranged: 412, whole: 412 },
        {
          headers: { 'if-match': '"other"', 'if-none-match': etag },
          ranged: 412,
          whole: 412,
        },
        {
          headers: { 'if-match': etag, 'if-none-match': etag },
          ranged: 304,
          whole: 304,
        },
      ]

      const expectedBytes = (status: number) => {
        if (status === 304 || status === 412) {
          return 0
        }
        return status === 206 ? 10 : bodySize
      }

      const results = await Promise.all(
        cases.flatMap(({ headers }) =>
          [false, true].map(async ranged => {
            const requestHeaders = new Headers(headers)
            if (ranged) {
              requestHeaders.set('Range', 'bytes=0-9')
            }
            const response = await fetch(url, { headers: requestHeaders })
            return {
              bytes: (await response.arrayBuffer()).byteLength,
              status: response.status,
            }
          }),
        ),
      )

      expect(results).toEqual(
        cases.flatMap(({ ranged, whole }) => [
          { bytes: expectedBytes(whole), status: whole },
          { bytes: expectedBytes(ranged), status: ranged },
        ]),
      )
    },
  )
})
