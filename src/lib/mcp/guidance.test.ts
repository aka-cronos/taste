import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createTools } from '@/lib/mcp/tools'
import { createTestD1 } from '@/test/d1'
import { fakeImages } from '@/test/items'
import { mcpResult, resultIn } from '@/test/mcp'

const ORIGIN = 'https://taste.example.com'
const SKILL_DIR = join(import.meta.dirname, '../../../skills/taste')
const PROTOCOL = '2026-07-28'
const ALL_MEDIA_RULE = 'send them all in media, in post order'
const MEDIA_RULES = [
  ALL_MEDIA_RULE,
  'PNG, JPEG, GIF or WebP',
  '10 files',
  'up to 10 MB',
  'up to 15 MB',
  'X serves GIFs as MP4',
  'over 15 MB, save the post as type "link"',
]
const MEMORY_RULE = 'at least 2 saved items'
const SAVE_URL_TEXT = /https:\/\/x\.com\/a\/1[\s\S]*Grid study/u

const promptsSchema = z.object({
  prompts: z.array(z.object({ name: z.string() })),
})
const messagesSchema = z.object({
  messages: z.array(z.object({ content: z.object({ text: z.string() }) })),
})
const toolsSchema = z.object({
  tools: z.array(z.object({ description: z.string(), name: z.string() })),
})

function rpc(method: string, params: object = {}) {
  return new Request(`${ORIGIN}/mcp`, {
    body: JSON.stringify({
      id: 1,
      jsonrpc: '2.0',
      method,
      params: {
        ...params,
        _meta: {
          'io.modelcontextprotocol/clientCapabilities': {},
          'io.modelcontextprotocol/protocolVersion': PROTOCOL,
        },
      },
    }),
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'MCP-Protocol-Version': PROTOCOL,
      'Mcp-Method': method,
      ...('name' in params ? { 'Mcp-Name': String(params.name) } : {}),
    },
    method: 'POST',
  })
}

async function call<T extends z.ZodType>(
  schema: T,
  writes: boolean,
  method: string,
  params?: object,
) {
  const { db } = createTestD1()
  const bucket = { delete: vi.fn(), get: vi.fn(), put: vi.fn() }
  const response = await createTools(
    { bucket, db, images: fakeImages() },
    ORIGIN,
    {
      writes,
    },
  ).fetch(rpc(method, params))
  expect(response.status, await response.clone().text()).toBe(200)
  return await mcpResult(response, schema)
}

describe('the taste skill', () => {
  it.each(['SKILL.md', 'references/likes.md', 'references/save-url.md'])(
    'says in %s when to use the memory tools',
    file => {
      const text = readFileSync(join(SKILL_DIR, file), 'utf8')
      expect(text).toContain('get_taste_profile')
      expect(text).toContain('save_memory')
    },
  )
})

describe('MCP agent guidance', () => {
  it('teaches curation in the server instructions', async () => {
    const { db } = createTestD1()
    const response = await createTools(
      {
        bucket: { delete: vi.fn(), get: vi.fn(), put: vi.fn() },
        db,
        images: fakeImages(),
      },
      ORIGIN,
      { writes: false },
    ).fetch(
      new Request(`${ORIGIN}/mcp`, {
        body: JSON.stringify({
          id: 1,
          jsonrpc: '2.0',
          method: 'initialize',
          params: {
            capabilities: {},
            clientInfo: { name: 'test', version: '1' },
            protocolVersion: '2025-11-25',
          },
        }),
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        method: 'POST',
      }),
    )
    const text = await response.text()
    const data = text.startsWith('{')
      ? text
      : text
          .split('\n')
          .find(line => line.startsWith('data: '))
          ?.slice(6)
    const { instructions } = resultIn(
      JSON.parse(data ?? ''),
      z.object({ instructions: z.string() }),
    )
    for (const rule of [
      'list_tags first',
      'palette',
      'creditAuthor',
      'get_taste_profile before curating',
      ...MEDIA_RULES,
      MEMORY_RULE,
    ]) {
      expect(instructions).toContain(rule)
    }
  })

  it('offers only the read prompt without write access', async () => {
    const listed = await call(promptsSchema, false, 'prompts/list')
    expect(listed.prompts.map(prompt => prompt.name)).toEqual([
      'find_references',
    ])
  })

  it('offers curation prompts with write access and fills in their arguments', async () => {
    const listed = await call(promptsSchema, true, 'prompts/list')
    expect(listed.prompts.map(prompt => prompt.name).sort()).toEqual([
      'curate_likes',
      'find_references',
      'save_url',
    ])
    const text = async (name: string, args: Record<string, string>) =>
      (
        await call(messagesSchema, true, 'prompts/get', {
          arguments: args,
          name,
        })
      ).messages[0]?.content.text
    expect(await text('curate_likes', {})).toContain(
      '50 most recent likes from X',
    )
    expect(
      await text('save_url', { note: 'Grid study', url: 'https://x.com/a/1' }),
    ).toMatch(SAVE_URL_TEXT)
    for (const name of ['curate_likes', 'save_url']) {
      // biome-ignore lint/performance/noAwaitInLoops: check each prompt separately
      const prompt = await text(name, { url: 'https://x.com/a/1' })
      for (const rule of [
        ALL_MEDIA_RULE,
        'get_taste_profile',
        'save_memory',
        MEMORY_RULE,
      ]) {
        expect(prompt).toContain(rule)
      }
    }
    const { tools } = await call(toolsSchema, true, 'tools/list')
    const description = tools.find(
      tool => tool.name === 'save_item',
    )?.description
    for (const rule of MEDIA_RULES) {
      expect(description).toContain(rule)
    }
    expect(
      tools.find(tool => tool.name === 'save_memory')?.description,
    ).toContain(MEMORY_RULE)
    expect(await text('find_references', { query: 'warm posters' })).toContain(
      'warm posters',
    )
  })
})

// Agents cache what `tools/list` returns, so a refactor must not change it.
it('advertises the same tools and input schemas', async () => {
  const { tools } = await call(
    z.object({ tools: z.unknown() }),
    true,
    'tools/list',
  )
  await expect(JSON.stringify(tools, null, 2)).toMatchFileSnapshot(
    '__snapshots__/tools-list.snap',
  )
})
