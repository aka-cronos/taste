import { z } from 'zod'
import { itemIdSchema } from '@/lib/items/edit-input'
import type { GalleryImage } from '@/lib/items/model'
import { galleryFiltersSchema } from '@/lib/items/search'

export interface CollectionSummary {
  /** How many items it has, in any status. */
  count: number
  /** The image of the item added last, among those that have one. */
  cover: GalleryImage | null
  /** Empty when the owner gave none. */
  description: string
  id: string
  name: string
}

export interface CollectionDetail extends CollectionSummary {
  /** Tags on its items, to filter by. */
  tags: string[]
}

/** A collection as an item sees it: whether the item is in it. */
export interface ItemCollection {
  id: string
  member: boolean
  name: string
}

export const COLLECTION_SORTS = [
  'newest',
  'oldest',
  'title-asc',
  'title-desc',
] as const
export type CollectionSort = (typeof COLLECTION_SORTS)[number]
export const DEFAULT_COLLECTION_SORT: CollectionSort = 'newest'

/** The order in a collection page's URL; the default one is left out. */
export const collectionSortSchema = z
  .object({ sort: z.enum(COLLECTION_SORTS).optional().catch(undefined) })
  .catch({})
  .transform(({ sort }) =>
    sort && sort !== DEFAULT_COLLECTION_SORT ? { sort } : {},
  )

export const collectionIdSchema = itemIdSchema

export const collectionFieldsSchema = z.object({
  description: z.string().trim().max(2000, 'Use 2,000 characters or fewer.'),
  name: z
    .string()
    .trim()
    .min(1, 'Enter a name.')
    .max(100, 'Use 100 characters or fewer.'),
})
export type CollectionFields = z.infer<typeof collectionFieldsSchema>

export const updateCollectionSchema = collectionIdSchema.and(
  collectionFieldsSchema,
)

export const membershipSchema = z.object({
  collectionId: collectionIdSchema.shape.id,
  itemId: itemIdSchema.shape.id,
  member: z.boolean(),
})
export type MembershipChange = z.infer<typeof membershipSchema>

export const collectionItemsSchema = collectionIdSchema
  .extend({ cursor: z.string().optional() })
  .and(collectionSortSchema)
  .and(galleryFiltersSchema)
