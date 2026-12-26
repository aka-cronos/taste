import type { GalleryItem, ItemFile } from '@/lib/items/model'

/** An item's `image` and `media` for its files, as the server sends them. */
export function filesOf(
  ...files: ItemFile[]
): Pick<GalleryItem, 'image' | 'media'> {
  const { kind: _kind, ...image } = files.find(
    file => file.kind === 'image',
  ) ?? { kind: null }
  return {
    image: 'url' in image ? image : null,
    media: files.map(({ placeholder: _placeholder, ...file }) => file),
  }
}
