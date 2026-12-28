import { describe, expect, it, vi } from 'vitest'
import { readJsonBody } from '@/lib/mcp/body'

const requestWith = (
  body: RequestInit['body'],
  headers: Record<string, string> = { 'content-type': 'application/json' },
) =>
  new Request('https://taste.example.com/mcp', {
    body,
    headers,
    method: 'POST',
    ...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
  })

/** A body that sends `text` and then nothing more, without ending. */
function unfinishedBody(text: string) {
  const cancel = vi.fn()
  const body = new ReadableStream({
    cancel,
    start: controller => controller.enqueue(new TextEncoder().encode(text)),
  })
  return { body, cancel }
}

describe('readJsonBody', () => {
  it('parses a body up to the size limit, counted in bytes', async () => {
    const text = '{"note":"ñandú"}'
    const maxBytes = new TextEncoder().encode(text).byteLength
    expect(await readJsonBody(requestWith(text), { maxBytes })).toEqual({
      json: { note: 'ñandú' },
    })
    expect(
      await readJsonBody(requestWith(text), { maxBytes: maxBytes - 1 }),
    ).toMatchObject({ status: 413 })
  })

  it('accepts no request over 24 MB', async () => {
    const largest = 24 * 1024 * 1024
    const jsonOf = (bytes: number) => `"${'a'.repeat(bytes - 2)}"`
    expect(await readJsonBody(requestWith(jsonOf(largest)))).toHaveProperty(
      'json',
    )
    const refused = await readJsonBody(requestWith(jsonOf(largest + 1)))
    expect(refused).toMatchObject({ status: 413 })
  })

  it('stops a body that goes over the limit before it ends', async () => {
    const { body, cancel } = unfinishedBody('{"a":1')
    expect(
      await readJsonBody(requestWith(body), { maxBytes: 5 }),
    ).toMatchObject({ status: 413 })
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce())
  })

  it('answers 408 and lets go of the body once the wait is over', async () => {
    const { body, cancel } = unfinishedBody('{')
    const wait = new AbortController()
    const reading = readJsonBody(requestWith(body), { signal: wait.signal })
    wait.abort()
    expect(await reading).toMatchObject({ status: 408 })
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce())
  })

  it('answers 408 when the wait was over before reading', async () => {
    expect(
      await readJsonBody(requestWith('{}'), { signal: AbortSignal.abort() }),
    ).toMatchObject({ status: 408 })
  })

  it.each([
    ['an empty body', null],
    ['invalid JSON', '{'],
  ])('answers 400 to %s', async (_, body) => {
    expect(await readJsonBody(requestWith(body))).toMatchObject({ status: 400 })
  })

  it.each([
    ['an unsupported', { 'content-type': 'text/plain' }],
    ['a misleading', { 'content-type': 'text/plain; a=application/json' }],
    ['a missing', {}],
  ])('answers 415 to %s content type without reading', async (_, headers) => {
    // Bytes, because a text body would add a content type of its own.
    const request = requestWith(new TextEncoder().encode('{'), headers)
    expect(await readJsonBody(request)).toMatchObject({ status: 415 })
    expect(request.bodyUsed).toBe(false)
  })

  it('accepts a JSON content type with parameters', async () => {
    const headers = { 'content-type': 'application/json; charset=utf-8' }
    expect(await readJsonBody(requestWith('{}', headers))).toEqual({ json: {} })
  })
})
