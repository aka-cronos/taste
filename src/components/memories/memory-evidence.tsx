import { Link } from '@tanstack/react-router'
import { useItemPanelLink } from '@/components/gallery/item-panel'
import { ItemThumbnail } from '@/components/gallery/item-thumbnail'
import type { ItemSummary } from '@/lib/items/model'

/**
 * The items that show a memory, as thumbnails that open them: in the Item
 * panel, when the route hosts it, or on their own page.
 */
export function MemoryEvidence({
  items,
  opens,
}: {
  items: ItemSummary[]
  opens: 'page' | 'panel'
}) {
  const panelLink = useItemPanelLink()
  return items.length > 0 ? (
    <ul aria-label='Evidence' className='flex flex-wrap gap-2'>
      {items.map(item => (
        <li key={item.id}>
          <Link
            aria-label={item.label}
            className='focus-visible:ring-ring/50 block rounded-lg transition-opacity outline-none hover:opacity-80 focus-visible:ring-3'
            title={item.label}
            {...(opens === 'panel'
              ? panelLink(item.id)
              : { params: { id: item.id }, to: '/items/$id' })}
          >
            <ItemThumbnail className='size-12' item={item} />
          </Link>
        </li>
      ))}
    </ul>
  ) : null
}
