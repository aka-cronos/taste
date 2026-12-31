import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { ownerMemories } from '@/lib/memories/store'
import { startColdIsolate } from '@/test/isolate/start'

/*
 * What a server function answers over HTTP when its input is malformed. The
 * unit tests run validators through a stand-in for Start that writes the error
 * itself; this is Start's own handler, in the production build.
 */

/** The public id the build gives a server function: its file and name. */
function serverFnPath(file: string, name: string) {
  const id = createHash('sha256')
    .update(`${file}--${name}_createServerFn_handler`)
    .digest('hex')
  return `/_serverFn/${id}`
}

/** `{ data }` as Start's client sends it, in seroval's JSON. */
function payload(data: Record<string, string>) {
  const record = (i: number, k: string[], v: unknown[]) => ({
    i,
    o: 0,
    p: { k, v },
    t: 10,
  })
  const values = Object.values(data).map(s => ({ s, t: 1 }))
  return JSON.stringify({
    f: 63,
    m: [],
    t: record(0, ['data'], [record(1, Object.keys(data), values)]),
  })
}

const HEADERS = { 'sec-fetch-site': 'same-origin', 'x-tsr-serverfn': 'true' }

type Isolate = Awaited<ReturnType<typeof startColdIsolate>>

function summary(answer: Awaited<ReturnType<Isolate['fetch']>>) {
  return {
    body: JSON.parse(answer.body),
    contentType: answer.headers.get('content-type'),
    serialized: answer.headers.get('x-tss-serialized'),
    status: answer.status,
  }
}

/**
 * The whole answer: a 200 that carries only an error, whose text is the list
 * of issues. Start's client throws it.
 */
function rejection(issues: Record<string, unknown>[]) {
  const text = JSON.stringify(issues, null, 2)
  // Seroval stores a string escaped, as it would stand inside quotes.
  const message = { s: JSON.stringify(text).slice(1, -1), t: 1 }
  const error = { c: '$TSR/Error', i: 1, s: { message }, t: 25 }
  return {
    body: { i: 0, o: 0, p: { k: ['error'], v: [error] }, t: 10 },
    contentType: 'application/json',
    serialized: 'true',
    status: 200,
  }
}

it('answers a public GET with the issues of its input', async () => {
  await using isolate = await startColdIsolate()
  const path = serverFnPath('src/lib/items/server.ts', 'getGalleryItem')
  const query = new URLSearchParams({ payload: payload({ id: '' }) })
  const answer = await isolate.fetch(`${path}?${query}`, { headers: HEADERS })
  expect(summary(answer)).toEqual(
    rejection([
      {
        origin: 'string',
        code: 'too_small',
        minimum: 1,
        inclusive: true,
        path: ['id'],
        message: 'Too small: expected string to have >=1 characters',
      },
    ]),
  )
}, 30_000)

it('answers an owner POST with every issue of its input and changes nothing', async () => {
  await using isolate = await startColdIsolate()
  const memories = ownerMemories(isolate.db)
  const { id } = await memories.save(
    { evidence: [], text: 'Synthetic memory' },
    'manual',
  )
  const before = await memories.list('published')
  expect(before).toHaveLength(1)
  const answer = await isolate.fetch(
    serverFnPath('src/lib/memories/server.ts', 'editMemory'),
    {
      body: payload({ id, status: 'inbox', text: ' ' }),
      headers: {
        ...HEADERS,
        'content-type': 'application/json',
        cookie: await isolate.ownerCookie(),
      },
      method: 'POST',
    },
  )
  expect(summary(answer)).toEqual(
    rejection([
      {
        expected: 'array',
        code: 'invalid_type',
        path: ['evidence'],
        message: 'Invalid input: expected array, received undefined',
      },
      {
        origin: 'string',
        code: 'too_small',
        minimum: 1,
        inclusive: true,
        path: ['text'],
        message: 'Enter a text.',
      },
      {
        code: 'unrecognized_keys',
        keys: ['status'],
        path: [],
        message: 'Unrecognized key: "status"',
      },
    ]),
  )
  expect(await memories.list('published')).toEqual(before)
}, 30_000)
