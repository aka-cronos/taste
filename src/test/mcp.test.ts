// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { mcpResult, mcpResultByContentType } from '@/test/mcp'

const schema = z.object({ ok: z.boolean() })
const JSON_BODY = '{"id":1,"jsonrpc":"2.0","result":{"ok":true}}'
const STREAM_BODY = `event: message\ndata: ${JSON_BODY}\n\n`
const NOTIFICATION = '{"jsonrpc":"2.0","method":"notifications/message"}'
const NO_DATA_LINE = 'Expected a line starting with "data: "'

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
    ).rejects.toThrow(NO_DATA_LINE)
  })

  it('finds the message only at the start of a line', async () => {
    const body = '{"id":1,"jsonrpc":"2.0","result":{"text":"data: {}"}}'
    const text = z.object({ text: z.string() })
    const stream = `event: message\ndata: ${body}\n\n`
    expect(
      await mcpResultByContentType(respond(stream, 'text/event-stream'), text),
    ).toEqual({ text: 'data: {}' })
    await expect(
      mcpResultByContentType(respond(body, 'text/event-stream'), text),
    ).rejects.toThrow(NO_DATA_LINE)
  })

  it.each([
    ['the response again', STREAM_BODY],
    ['a notification', `event: message\ndata: ${NOTIFICATION}\n\n`],
    ['stray text', 'stray text'],
  ])('reject an event stream with %s after the response', async (_, extra) => {
    await expect(
      mcpResultByContentType(
        respond(STREAM_BODY + extra, 'text/event-stream'),
        schema,
      ),
    ).rejects.toThrow(SyntaxError)
  })
})
