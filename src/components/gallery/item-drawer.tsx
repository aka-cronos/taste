import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { GalleryDrawer } from '@/components/gallery/gallery-drawer'
import { LEAVE_ACTED_ITEM, useItemPanel } from '@/components/gallery/item-panel'
import { ItemPanelContent } from '@/components/gallery/item-panel-content'
import type { InboxAction } from '@/components/inbox/inbox-actions'
import { useOwner } from '@/lib/auth/use-owner'
import type { ItemView } from '@/lib/items/item-view'
import type { GalleryItem } from '@/lib/items/model'
import { isInboxItem, itemLabel } from '@/lib/items/model'
import { itemOnScreen, itemQuery } from '@/lib/queries'

function DrawerMessage({ children }: { children: string }) {
  return <p className='text-muted-foreground py-8 text-center'>{children}</p>
}

/**
 * What the drawer can show of an item with only the data of its card or inbox
 * row: everything but the owner's tools.
 */
function cardView(item: GalleryItem): ItemView {
  return { editor: null, item, published: !isInboxItem(item), tags: [] }
}

/**
 * The open item of the Item panel, in a drawer over the route that hosts it.
 * The owner can edit the item in place. `onActed` replaces what follows an
 * action on it; by default the drawer closes once the item is gone.
 */
export function ItemDrawer({
  onActed,
}: {
  onActed?: (action: InboxAction) => unknown
}) {
  const { close, item: id } = useItemPanel()
  const owner = useOwner()
  const [lastId, setLastId] = useState(id)
  if (id && lastId !== id) {
    setLastId(id)
  }
  const queryClient = useQueryClient()
  const shownId = id ?? lastId ?? ''
  const { data: view, isError } = useQuery({
    ...itemQuery(shownId, owner?.email),
    enabled: Boolean(id),
    placeholderData: () => {
      const item = itemOnScreen(queryClient, shownId, owner?.email)
      return item && cardView(item)
    },
    retryOnMount: false,
  })
  let title = 'Loading…'
  let body = <DrawerMessage>Loading…</DrawerMessage>
  // A failed refetch keeps the loaded item, and any edits in its form.
  if (view) {
    title = itemLabel(view.item)
    body = (
      <ItemPanelContent
        onActed={
          onActed ??
          (action =>
            action === 'publish' ? undefined : close(LEAVE_ACTED_ITEM))
        }
        variant='drawer'
        view={view}
      />
    )
  } else if (isError) {
    title = 'Could not load the item'
    body = <DrawerMessage>Please try again.</DrawerMessage>
  } else if (view === null) {
    title = 'Item not found'
    body = <DrawerMessage>This item is no longer available.</DrawerMessage>
  }
  return (
    <GalleryDrawer
      contentKey={id ?? lastId}
      onClose={() => close()}
      open={Boolean(id)}
      title={title}
    >
      {body}
    </GalleryDrawer>
  )
}
