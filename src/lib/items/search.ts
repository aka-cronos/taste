import { z } from 'zod'
import { ITEM_TYPES, normalizeTagName } from '@/lib/items/model'

/** Shared by URL validation and server callers, including MCP tools. */
export const galleryFiltersSchema = z
  .object({
    q: z.string().trim().optional().catch(undefined),
    tags: z
      .union([
        z.string().transform(tag => [tag]),
        z.array(z.string().catch('')),
      ])
      .transform(tags =>
        [...new Set(tags.map(normalizeTagName).filter(Boolean))].sort(),
      )
      .optional()
      .catch(undefined),
    type: z.enum(ITEM_TYPES).optional().catch(undefined),
  })
  .catch({})
  .transform(({ q, tags, type }) => ({
    ...(q ? { q } : {}),
    ...(tags?.length ? { tags } : {}),
    ...(type ? { type } : {}),
  }))

export type GalleryFilters = z.output<typeof galleryFiltersSchema>

export function normalizeGalleryFilters(input: unknown): GalleryFilters {
  return galleryFiltersSchema.parse(input)
}
