import { describe, expect, it } from 'vitest'
import { readJsonBody } from '@/lib/mcp/body'

const bodyOf = (text: string) => new Response(text).body

describe('readJsonBody', () => {
  it('parses a body up to the size limit, counted in bytes', async () => {
    const text = '{"note":"ñandú"}'
    const maxBytes = new TextEncoder().encode(text).byteLength
    expect(await readJsonBody(bodyOf(text), { maxBytes })).toEqual({
      json: { note: 'ñandú' },
    })
    expect(
      await readJsonBody(bodyOf(text), { maxBytes: maxBytes - 1 }),
    ).toMatchObject({ status: 413 })
  })

  it('answers 408 once the wait is over', async () => {
    expect(
      await readJsonBody(bodyOf('{}'), { signal: AbortSignal.abort() }),
    ).toMatchObject({ status: 408 })
  })

  it.each([
    ['an empty body', null],
    ['invalid JSON', bodyOf('{')],
  ])('answers 400 to %s', async (_, body) => {
    expect(await readJsonBody(body)).toMatchObject({ status: 400 })
  })
})
