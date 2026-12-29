import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { PublicFetcher } from '@/lib/items/fetch-url'
import type { IntakeStorage } from '@/lib/items/intake'
import { ITEM_TYPES } from '@/lib/items/model'
import { MAX_SEARCH_WORDS } from '@/lib/items/read'
import { ownerItems } from '@/lib/items/store'
import {
  registerReadPrompts,
  registerWritePrompts,
  SERVER_INSTRUCTIONS,
} from '@/lib/mcp/guidance'
import {
  saveItemSchema,
  saveMcpItem,
  saveMcpMemory,
  saveMemorySchema,
  updateItemSchema,
  updateMcpItem,
} from '@/lib/mcp/write'
import { ownerMemories } from '@/lib/memories/store'

const IMAGE_URLS = new Set(['displayUrl', 'previewUrl', 'url'])

function result(value: unknown, origin: string) {
  const text = JSON.stringify(value, (key, entry) => {
    if (key === 'placeholder') {
      // Only for pages: to an agent it is a few hundred characters of noise.
      return
    }
    return IMAGE_URLS.has(key) &&
      typeof entry === 'string' &&
      entry.startsWith('/media/')
      ? new URL(entry, origin).href
      : entry
  })
  return { content: [{ text, type: 'text' as const }] }
}

/**
 * The largest request, in bytes. It fits the largest single file, a 15 MB clip
 * (20 MB in base64), or 17 MB of files together, with room for the item's text.
 * Do not raise it: the SDK holds several copies of the request, so saving that
 * clip already peaks near 110 MB of the 128 MB a Worker has.
 */
const MAX_REQUEST_BYTES = 24 * 1024 * 1024

/**
 * The MCP server for the owner's items and memories. Write tools are offered
 * only when the access token grants writes.
 */
export function createTools(
  storage: IntakeStorage,
  origin: string,
  { fetchUrl, writes }: { fetchUrl?: PublicFetcher; writes: boolean },
) {
  const items = ownerItems(storage)
  return createMcpHandler(
    () => {
      const server = new McpServer(
        { name: 'taste', version: '1.0.0' },
        { instructions: SERVER_INSTRUCTIONS },
      )
      const annotations = {
        destructiveHint: false,
        openWorldHint: false,
        readOnlyHint: true,
      }
      server.registerTool(
        'search_items',
        {
          annotations,
          description:
            'Search the owner’s references by full text, tags, type and status. Call list_tags first to pick tags from the owner’s vocabulary. Omit status to include published and inbox items. Returns items with tags, credit and absolute image URLs; follow nextCursor for more results.',
          inputSchema: z.object({
            cursor: z
              .string()
              .max(500)
              .optional()
              .describe('nextCursor from a previous search_items result.'),
            limit: z
              .number()
              .int()
              .min(1)
              .max(100)
              .optional()
              .describe('Results per page.'),
            q: z
              .string()
              .max(2000)
              .optional()
              .describe(
                `Full-text query over title, description, note and tags. Items must have every word (AND); only the first ${MAX_SEARCH_WORDS} different words count.`,
              ),
            status: z
              .enum(['inbox', 'published'])
              .optional()
              .describe(
                'inbox: saved by agents, awaiting review. published: public.',
              ),
            tags: z
              .array(z.string().max(200))
              .max(50)
              .optional()
              .describe('Items must have every tag (AND).'),
            type: z.enum(ITEM_TYPES).optional(),
          }),
        },
        async input => result(await items.list(input), origin),
      )
      server.registerTool(
        'get_item',
        {
          annotations,
          description:
            'Get a reference by its id, including inbox items. Returns null if it does not exist.',
          inputSchema: z.object({ id: z.string().min(1).max(500) }),
        },
        async ({ id }) => result(await items.get(id), origin),
      )
      server.registerTool(
        'list_tags',
        {
          annotations,
          description:
            'List every tag with the number of items using it, including inbox items. Call this before saving or tagging so you reuse the owner’s vocabulary instead of inventing synonyms.',
          inputSchema: z.object({}),
        },
        async () => result(await items.tags(), origin),
      )
      server.registerTool(
        'get_taste_profile',
        {
          annotations,
          description:
            'Get what is known about the owner’s taste: memories (short insights the owner approved, each with the ids of the items that show it as evidence) and notMyTaste (insights the owner discarded lately). Call this before curating. Call get_item on an evidence id only when you need to see an example.',
          inputSchema: z.object({}),
        },
        async () => result(await ownerMemories(storage.db).profile(), origin),
      )
      registerReadPrompts(server)
      if (writes) {
        server.registerTool(
          'save_item',
          {
            annotations: {
              destructiveHint: false,
              openWorldHint: true,
              readOnlyHint: false,
            },
            description:
              'Save a reference to the owner’s inbox for review. Requires a rich visual description (subject, style, palette, medium, composition); reuse tags from list_tags and always pass credit. Posts with visuals: type "image" with sourceUrl for the post and its files in media. When a post has several photos, GIFs or short videos, send them all in media, in post order; the first is the cover. media takes up to 10 files, each a url (or raw base64 plus contentType): PNG, JPEG, GIF or WebP up to 10 MB, MP4 up to 15 MB. X serves GIFs as MP4. If a video is over 15 MB, save the post as type "link" with sourceUrl and no media: Taste keeps a cover and the link. imageUrl (or imageBase64 plus imageContentType) is shorthand for a single image. Pages: type "link" with sourceUrl; Taste fetches the cover unless you send media. Notes: type "note" with note. Duplicates (same sourceUrl or any same file) return duplicate: true and the existing item, merging tags only. Sources the owner discarded are rejected; skip them.',
            inputSchema: saveItemSchema,
          },
          async input =>
            result(await saveMcpItem(storage, input, fetchUrl), origin),
        )
        registerWritePrompts(server)
        server.registerTool(
          'update_item',
          {
            annotations: {
              destructiveHint: true,
              openWorldHint: false,
              readOnlyHint: false,
            },
            description:
              'Edit an item’s title, description, note, tags or credit, e.g. to re-tag with the owner’s vocabulary or enrich a thin description. Only supplied fields change; tags replace the complete list, so send existing tags you want to keep; empty strings clear optional text. Cannot change status, origin or source, publish, or delete.',
            inputSchema: updateItemSchema,
          },
          async input => result(await updateMcpItem(items, input), origin),
        )
        server.registerTool(
          'save_memory',
          {
            annotations: {
              destructiveHint: false,
              openWorldHint: false,
              readOnlyHint: false,
            },
            description:
              'Propose a memory: one short insight about the owner’s taste. Call it when you notice a pattern backed by at least 2 saved items, and cite those items as evidence. Call get_taste_profile first and skip insights it already covers. The memory waits in the owner’s inbox for approval. Rejected when the same text is already saved or the owner discarded it; do not reword and retry. Cannot edit or delete memories.',
            inputSchema: saveMemorySchema,
          },
          async input => result(await saveMcpMemory(storage.db, input), origin),
        )
      }
      return server
    },
    { legacy: 'stateless', maxRequestBodySize: MAX_REQUEST_BYTES },
  )
}
