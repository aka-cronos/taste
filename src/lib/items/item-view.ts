import type { ItemEditorData } from '@/lib/items/edit-input'
import { editorValues } from '@/lib/items/edit-input'
import { getOwnerItem, getOwnerTags } from '@/lib/items/manage-server'
import type { GalleryItem, OwnerItem } from '@/lib/items/model'
import { getGalleryItem } from '@/lib/items/server'

/** What the item page and the item drawer show for one item. */
export interface ItemView {
  /** The owner's edit data, or null for visitors. */
  editor: ItemEditorData | null
  item: GalleryItem
  /** True when the item is in the public gallery and can be shared. */
  published: boolean
  /** Tag suggestions for the editor: every tag in use. */
  tags: string[]
}

/** What the owner sees of an item; null when there is none. */
export function ownerItemView(
  item: OwnerItem | null,
  tags: string[],
): ItemView | null {
  return item
    ? {
        editor: editorValues(item),
        item,
        published: item.status === 'published',
        tags,
      }
    : null
}

/**
 * Loads an item for the owner (any status, with edit data) or for a visitor
 * (published items only). Returns null when the item is not visible.
 */
export async function loadItemView(
  id: string,
  signedIn: boolean,
  signal?: AbortSignal,
): Promise<ItemView | null> {
  if (!signedIn) {
    // Visitors only ever get published items.
    const item = await getGalleryItem({ data: { id }, signal })
    return item ? { editor: null, item, published: true, tags: [] } : null
  }
  const [item, tags] = await Promise.all([
    getOwnerItem({ data: { id }, signal }),
    getOwnerTags({ signal }),
  ])
  return ownerItemView(item, tags)
}
