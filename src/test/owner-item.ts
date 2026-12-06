import type { GalleryItem, OwnerItem } from '@/lib/items/model'

/** The owner's view of a gallery item, for mocked server functions. */
export function ownerItemFor(
  item: GalleryItem,
  fields: Partial<OwnerItem> = {},
): OwnerItem {
  return {
    ...item,
    creditAuthor: null,
    creditUrl: null,
    origin: 'manual',
    status: 'published',
    ...fields,
  }
}
