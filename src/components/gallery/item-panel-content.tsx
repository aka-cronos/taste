import type { ComponentProps } from 'react'
import { ItemCollections } from '@/components/collections/item-collections'
import { ItemDetail } from '@/components/gallery/item-detail'
import { ItemEditor } from '@/components/gallery/item-editor'
import { useOwner } from '@/lib/auth/use-owner'
import type { ItemView } from '@/lib/items/item-view'

/**
 * An item's detail and, for the owner, its collections and its editor, which
 * asks before navigation throws away unsaved changes. The drawer and the full item page
 * both show this.
 */
export function ItemPanelContent({
  variant,
  view: { editor, item, published, tags },
  ...editorProps
}: Pick<
  ComponentProps<typeof ItemEditor>,
  'onActed' | 'onEditingEnd' | 'startEditing'
> &
  Pick<ComponentProps<typeof ItemDetail>, 'variant'> & { view: ItemView }) {
  const owner = useOwner()
  return (
    <ItemDetail
      editor={
        owner && editor ? (
          <>
            <ItemCollections email={owner.email} itemId={item.id} />
            <ItemEditor
              initial={editor}
              key={JSON.stringify(editor)}
              tags={tags}
              {...editorProps}
            />
          </>
        ) : null
      }
      item={item}
      published={published}
      variant={variant}
    />
  )
}
