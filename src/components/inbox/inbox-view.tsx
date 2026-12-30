import { Link } from '@tanstack/react-router'
import { ItemDrawer } from '@/components/gallery/item-drawer'
import {
  LEAVE_ACTED_ITEM,
  useItemPanel,
  useItemPanelLink,
} from '@/components/gallery/item-panel'
import { ItemThumbnail } from '@/components/gallery/item-thumbnail'
import { MediaCount } from '@/components/gallery/media-marks'
import type { InboxAction } from '@/components/inbox/inbox-actions'
import { itemReview } from '@/components/inbox/inbox-actions'
import { ReviewLayout } from '@/components/inbox/review-layout'
import {
  OriginBadge,
  ReviewList,
  useReviewSelection,
} from '@/components/inbox/review-list'
import { ListEmpty } from '@/components/list-empty'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import type { OwnerItem } from '@/lib/items/model'
import { hostnameOf, itemCountLabel, itemLabel } from '@/lib/items/model'
import { SOURCE_LINK } from '@/lib/items/source-link'

interface InboxViewProps {
  /** How many items wait in the inbox, which can exceed those listed. */
  count: number
  items: OwnerItem[]
}

const mutationKey = ['owner', 'inbox-actions'] as const

function InboxItem({ item }: { item: OwnerItem }) {
  const label = itemLabel(item)
  const panelLink = useItemPanelLink()
  return (
    <>
      <div className='flex flex-wrap items-center gap-2'>
        <Link
          className='leading-snug font-medium wrap-anywhere hover:underline'
          {...panelLink(item.id)}
        >
          {label}
        </Link>
        <OriginBadge agentLabel='Saved by an agent' origin={item.origin} />
      </div>
      {item.description && item.description !== label ? (
        <p className='text-muted-foreground line-clamp-3 text-sm wrap-anywhere'>
          {item.description}
        </p>
      ) : null}
      {item.tags.length > 0 ? (
        <ul aria-label='Tags' className='flex flex-wrap gap-1'>
          {item.tags.map(tag => (
            <li key={tag}>
              <Badge variant='secondary'>{tag}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
      {item.sourceUrl ? (
        <a
          className='text-muted-foreground w-fit truncate text-xs underline-offset-4 hover:underline'
          href={item.sourceUrl}
          {...SOURCE_LINK}
        >
          {hostnameOf(item.sourceUrl)}
        </a>
      ) : null}
    </>
  )
}

/** An item's thumbnail; with several files, it opens them all in the drawer. */
function InboxThumbnail({ item }: { item: OwnerItem }) {
  const panelLink = useItemPanelLink()
  const thumbnail = <ItemThumbnail className='size-20' item={item} />
  const count = item.media.length
  return count > 1 ? (
    <Link
      aria-label={`Preview ${count} files`}
      className='focus-visible:ring-ring/50 relative shrink-0 self-start rounded-lg outline-none focus-visible:ring-3'
      {...panelLink(item.id)}
    >
      {thumbnail}
      <MediaCount className='right-1 bottom-1' count={count} />
    </Link>
  ) : (
    thumbnail
  )
}

/** The owner's review queue: publish, discard or delete what agents saved. */
export function InboxView({ count, items }: InboxViewProps) {
  const panel = useItemPanel()
  const selection = useReviewSelection()

  /** Moves the drawer on from the item it just acted on. */
  function leaveActedItem(action: InboxAction) {
    const index = items.findIndex(item => item.id === panel.item)
    const next = index === -1 ? undefined : items[index + 1]
    if (panel.item) {
      selection.deselect([panel.item])
    }
    return next && action !== 'delete'
      ? panel.openItem(next.id, LEAVE_ACTED_ITEM)
      : panel.close(LEAVE_ACTED_ITEM)
  }

  return (
    <ReviewLayout
      current='inbox'
      description={
        <>
          Publish what fits your taste. Discard what doesn&apos;t, and agents
          won&apos;t save it again. Delete removes it and remembers nothing.
        </>
      }
      status={
        count === 0
          ? 'Nothing to review.'
          : `${itemCountLabel(count)} waiting. Only you can see them.`
      }
      title='Inbox'
    >
      {items.length === 0 ? (
        <ListEmpty title='Your inbox is empty.'>
          Items your agents save show up here.
        </ListEmpty>
      ) : (
        <ReviewList
          count={count}
          edit={{
            link: item => (
              <Link
                className={buttonVariants({ size: 'sm', variant: 'outline' })}
                // The form sits below the media on phones.
                hash='edit'
                params={{ id: item.id }}
                search={{ edit: true }}
                to='/items/$id'
              >
                Edit
              </Link>
            ),
          }}
          entries={items}
          label='Inbox items'
          labelOf={itemLabel}
          mutationKey={mutationKey}
          renderEntry={item => <InboxItem item={item} />}
          selection={selection}
          subject={itemReview}
          thumbnail={item => <InboxThumbnail item={item} />}
        />
      )}
      <ItemDrawer onActed={leaveActedItem} />
    </ReviewLayout>
  )
}
