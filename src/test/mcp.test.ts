// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { mcpResult } from '@/test/mcp'

const schema = z.object({ ok: z.boolean() })
const JSON_BODY = '{"id":1,"jsonrpc":"2.0","result":{"ok":true}}'
const STREAM_BODY = `event: message\ndata: ${JSON_BODY}\n\n`

const respond = (body: string, contentType: string) =>
  new Response(body, { headers: { 'content-type': contentType } })

describe('mcpResult', () => {
  it('reads a JSON body', async () => {
    const json = respond(JSON_BODY, 'application/json')
    expect(await mcpResult(json, schema)).toEqual({ ok: true })
  })

  it('rejects an event stream declared as JSON', async () => {
    await expect(
      mcpResult(respond(STREAM_BODY, 'application/json'), schema),
    ).rejects.toThrow(SyntaxError)
  })

  it('rejects an event stream declared as one', async () => {
    await expect(
      mcpResult(respond(STREAM_BODY, 'text/event-stream'), schema),
    ).rejects.toThrow(SyntaxError)
  })
})
