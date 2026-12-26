import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { ownedTest } from './support/owned'
import { publishImage } from './support/publish-image'

describe('Media preconditions', { session: 'owner' }, () => {
  ownedTest(
    'failed write preconditions answer 412 and fresh cache validators answer 304',
    async ({ app, browser, screen, ownedPaths }) => {
      const fixtures = { app, browser, screen }
      const path = await publishImage(
        fixtures,
        `Conditional media ${randomUUID()}`,
        {
          height: 120,
          width: 180,
        },
      )
      ownedPaths.push(path)
      const url = new URL(path.replace('/items/', '/media/items/'), app.baseUrl)
      const original = await fetch(url)
      const etag = original.headers.get('etag') ?? ''
      await original.arrayBuffer()
      const cases = [
        { header: 'If-Match', value: '"wrong-etag"', status: 412 },
        {
          header: 'If-Unmodified-Since',
          value: 'Sat, 01 Jan 2000 00:00:00 GMT',
          status: 412,
        },
        { header: 'If-None-Match', value: etag, status: 304 },
        {
          header: 'If-Modified-Since',
          value: 'Fri, 01 Jan 2100 00:00:00 GMT',
          status: 304,
        },
      ]

      const results = await Promise.all(
        cases.flatMap(({ header, value }) =>
          [false, true].map(async range => {
            const headers = new Headers({ [header]: value })
            if (range) {
              headers.set('Range', 'bytes=0-9')
            }
            const response = await fetch(url, { headers })
            return {
              status: response.status,
              bytes: (await response.arrayBuffer()).byteLength,
            }
          }),
        ),
      )

      expect(original.status).toBe(200)
      expect(etag).toBeTruthy()
      expect(results).toEqual(
        cases.flatMap(({ status }) => [
          { status, bytes: 0 },
          { status, bytes: 0 },
        ]),
      )
    },
  )
})
