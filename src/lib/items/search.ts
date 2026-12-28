import { z } from 'zod'
import { ITEM_TYPES, MAX_TAG_LENGTH, normalizeTagName } from '@/lib/items/model'

const MAX_SEARCH_LENGTH = 200
const MAX_TAGS = 20

const searchSchema = z.string().trim()

/** The different tags asked for, by their normalized names. */
const tagsSchema = z
  .union([z.string().transform(tag => [tag]), z.array(z.string().catch(''))])
  .transform(tags => [...new Set(tags.map(normalizeTagName).filter(Boolean))])

function filtersSchema(
  search: z.ZodType<string>,
  tagNames: z.ZodType<string[]>,
) {
  return z
    .object({
      q: search.optional().catch(undefined),
      tags: tagNames
        .transform(tags => tags.sort())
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
}

/**
 * What the stores filter by, without limits. Items must have every tag, so
 * dropping one returns items nobody asked for: that is only acceptable in a
 * URL (`galleryFiltersSchema`). The MCP server rejects too many tags instead.
 */
export const itemFiltersSchema = filtersSchema(searchSchema, tagsSchema)

/**
 * The filters of a URL and of the server functions behind it. Anyone can write
 * them, so what goes over a limit is cut or dropped, never an error page.
 */
export const galleryFiltersSchema = filtersSchema(
  searchSchema.transform(q =>
    Array.from(q).slice(0, MAX_SEARCH_LENGTH).join('').trimEnd(),
  ),
  // A tag cut short would be another tag, so a long one is dropped.
  tagsSchema.transform(tags =>
    tags.filter(tag => tag.length <= MAX_TAG_LENGTH).slice(0, MAX_TAGS),
  ),
)

export type GalleryFilters = z.output<typeof galleryFiltersSchema>

export function normalizeGalleryFilters(input: unknown): GalleryFilters {
  return galleryFiltersSchema.parse(input)
}
