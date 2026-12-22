import { z } from 'zod'
import { editItemSchema } from '@/lib/items/edit-input'
import type { PublicFetcher } from '@/lib/items/fetch-url'
import { fetchPublicUrl } from '@/lib/items/fetch-url'
import type { IntakeStorage } from '@/lib/items/intake'
import { IntakeError, intakeItem } from '@/lib/items/intake'
import {
  GENERIC_SAVE_ERROR,
  IMAGE_TYPES,
  MAX_MEDIA,
  MEDIA_COUNT_ERROR,
  MEDIA_TYPES,
} from '@/lib/items/intake-schema'
import { ITEM_TYPES } from '@/lib/items/model'
import type { DiscardEntry, OwnerItems } from '@/lib/items/store'
import type { MemoryDraft } from '@/lib/memories/model'
import { memoryDraftSchema } from '@/lib/memories/model'
import { MemoryError, ownerMemories } from '@/lib/memories/store'

export const saveItemSchema = z.strictObject({
  creditAuthor: z
    .string()
    .optional()
    .describe('Creator’s name or handle, e.g. "@studio".'),
  creditUrl: z
    .string()
    .optional()
    .describe('Creator’s profile or the original work.'),
  description: z
    .string({ error: 'A description is required.' })
    .describe(
      'Rich visual description: subject, style, palette, medium, composition and why it is worth keeping.',
    ),
  imageBase64: z
    .string()
    .optional()
    .describe('Raw base64 image bytes, without a data: prefix.'),
  imageContentType: z.enum(IMAGE_TYPES).optional(),
  imageUrl: z
    .string()
    .optional()
    .describe(
      'Largest available image URL. Taste stores a copy. Shorthand for media with one image; image items only, never together with media.',
    ),
  media: z
    .array(
      z.strictObject({
        base64: z
          .string()
          .optional()
          .describe(
            'Raw base64 bytes, without a data: prefix, when there is no URL.',
          ),
        contentType: z
          .enum(MEDIA_TYPES)
          .optional()
          .describe(
            'Required with base64; with url, the server’s type is used.',
          ),
        url: z
          .string()
          .optional()
          .describe('Direct URL of the largest file. Preferred over base64.'),
      }),
    )
    .max(MAX_MEDIA, MEDIA_COUNT_ERROR)
    .optional()
    .describe(
      'Every photo, GIF and short video of the post, in post order; the first is the cover. Image and link items. PNG, JPEG, GIF or WebP up to 10 MB, MP4 up to 15 MB, at most 10 files; those sent as base64, up to 17 MB together. One invalid file rejects the whole save.',
    ),
  note: z
    .string()
    .optional()
    .describe('The owner’s own note, or the body of a note item.'),
  sourceUrl: z
    .string()
    .optional()
    .describe(
      'Post or page the reference came from; duplicates are detected by it, so save a post once, with all its files in media. Links and images only; for note citations use creditUrl.',
    ),
  tags: z
    .array(z.string())
    .optional()
    .describe('3-8 lowercase tags, reusing existing ones from list_tags.'),
  title: z
    .string()
    .optional()
    .describe('Short title; links fetch one if omitted.'),
  type: z.enum(ITEM_TYPES),
})

export type SaveItemInput = z.output<typeof saveItemSchema>

export const updateItemSchema = editItemSchema
  .partial()
  .required({ id: true })
  .strict()

const { evidence, text } = memoryDraftSchema.shape
export const saveMemorySchema = memoryDraftSchema.extend({
  evidence: evidence.describe(
    'Ids of the saved items that show the pattern, at most 5.',
  ),
  text: text.describe(
    'One short insight about the owner’s taste, e.g. "Light, almost monochrome dashboards with a single accent."',
  ),
})

function mcpImage(input: SaveItemInput) {
  if (
    input.imageUrl === undefined &&
    input.imageBase64 === undefined &&
    input.imageContentType === undefined
  ) {
    return
  }
  return {
    ...(input.imageUrl === undefined ? {} : { url: input.imageUrl }),
    ...(input.imageBase64 === undefined ? {} : { base64: input.imageBase64 }),
    ...(input.imageContentType === undefined
      ? {}
      : { contentType: input.imageContentType }),
  }
}

function mcpMedia({ media }: SaveItemInput) {
  return media?.map(({ contentType, ...file }) =>
    file.url === undefined ? { ...file, contentType } : file,
  )
}

function formatDiscardedError(message: string, discard: DiscardEntry) {
  const details = [
    discard.title ? `title: ${discard.title}` : null,
    discard.sourceUrl ? `sourceUrl: ${discard.sourceUrl}` : null,
    discard.sourceHost ? `sourceHost: ${discard.sourceHost}` : null,
    `discardedAt: ${new Date(discard.discardedAt).toISOString()}`,
  ].filter(Boolean)
  return `${message} Discarded entry: ${details.join('; ')}.`
}

export async function saveMcpItem(
  storage: IntakeStorage,
  input: SaveItemInput,
  fetchUrl: PublicFetcher = fetchPublicUrl,
) {
  try {
    return await intakeItem(
      { fetchUrl, storage },
      {
        by: 'agent',
        creditAuthor: input.creditAuthor,
        creditUrl: input.creditUrl,
        description: input.description,
        image: mcpImage(input),
        media: mcpMedia(input),
        note: input.note,
        sourceUrl: input.sourceUrl,
        tags: input.tags,
        title: input.title,
        type: input.type,
      },
    )
  } catch (error) {
    if (error instanceof IntakeError) {
      const message =
        error.reason === 'discarded' && error.discard
          ? formatDiscardedError(error.message, error.discard)
          : error.message
      // biome-ignore lint/style/useErrorCause: return a plain agent-facing message across the MCP boundary
      throw new Error(message)
    }
    console.error('MCP save_item failed:', error)
    // biome-ignore lint/style/useErrorCause: intentionally hide internal error details from agents
    throw new Error(GENERIC_SAVE_ERROR)
  }
}

/** Changes only the supplied fields; tags replace the complete list. */
export async function updateMcpItem(
  items: OwnerItems,
  { id, ...changes }: z.output<typeof updateItemSchema>,
) {
  const item = await items.update(id, changes)
  if (!item) {
    throw new Error('Item not found.')
  }
  return item
}

export async function saveMcpMemory(db: D1Database, draft: MemoryDraft) {
  try {
    return await ownerMemories(db).save(draft, 'agent')
  } catch (error) {
    if (error instanceof MemoryError) {
      throw error
    }
    console.error('MCP save_memory failed:', error)
    // biome-ignore lint/style/useErrorCause: intentionally hide internal error details from agents
    throw new Error('Could not save the memory. Try again.')
  }
}
