// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { mcpResult, mcpResultByContentType } from '@/test/mcp'

const schema = z.object({ ok: z.boolean() })
const JSON_BODY = '{"id":1,"jsonrpc":"2.0","result":{"ok":true}}'
const STREAM_BODY = `event: message\ndata: ${JSON_BODY}\n\n`

const respond = (body: string, contentType: string) =>
  new Response(body, { headers: { 'content-type': contentType } })

describe('the MCP response decoders', () => {
  it('read the formats they accept', async () => {
    const json = () => respond(JSON_BODY, 'application/json')
    const stream = respond(STREAM_BODY, 'text/event-stream')
    expect(await mcpResult(json(), schema)).toEqual({ ok: true })
    expect(await mcpResultByContentType(json(), schema)).toEqual({ ok: true })
    expect(await mcpResultByContentType(stream, schema)).toEqual({ ok: true })
  })

  it.each([
    ['JSON only', mcpResult],
    ['by content type', mcpResultByContentType],
  ])('reject an event stream declared as JSON: %s', async (_, decode) => {
    await expect(
      decode(respond(STREAM_BODY, 'application/json'), schema),
    ).rejects.toThrow(SyntaxError)
  })

  it('reject a format they do not accept or that was not declared', async () => {
    await expect(
      mcpResult(respond(STREAM_BODY, 'text/event-stream'), schema),
    ).rejects.toThrow(SyntaxError)
    await expect(
      mcpResultByContentType(respond(JSON_BODY, 'text/event-stream'), schema),
    ).rejects.toThrow(SyntaxError)
  })
})
