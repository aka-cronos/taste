import { Link, useHydrated } from '@tanstack/react-router'
import { BotIcon, FileTextIcon, LinkIcon, UserIcon } from 'lucide-react'
import { useState } from 'react'
import { ItemDrawer } from '@/components/gallery/item-drawer'
import {
  itemPanelLink,
  LEAVE_ACTED_ITEM,
  useItemPanel,
} from '@/components/gallery/item-panel'
import type {
  InboxAction,
  InboxRemoval,
} from '@/components/inbox/inbox-actions'
import {
  InboxRemovalDialog,
  useInboxAction,
} from '@/components/inbox/inbox-actions'
import { ReviewEmpty, ReviewLayout } from '@/components/inbox/review-layout'
import { MediaImage } from '@/components/media-image'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import type { OwnerItem } from '@/lib/items/model'
import { hostnameOf, itemCountLabel, itemLabel } from '@/lib/items/model'

interface InboxViewProps {
  /** How many items wait in the inbox, which can exceed those listed. */
  count: number
  items: OwnerItem[]
}

function Thumbnail({ item }: { item: OwnerItem }) {
  if (item.image) {
    return (
      <MediaImage
        alt=''
        boxClassName='size-20 shrink-0 rounded-lg'
        className='size-full object-cover'
        image={item.image}
        loading='lazy'
        src={item.image.previewUrl ?? item.image.url}
      />
    )
  }
  const Icon = item.type === 'link' ? LinkIcon : FileTextIcon
  return (
    <div className='bg-muted text-muted-foreground flex size-20 shrink-0 items-center justify-center rounded-lg'>
      <Icon aria-hidden className='size-6' />
    </div>
  )
}

function Origin({ origin }: { origin: OwnerItem['origin'] }) {
  return origin === 'agent' ? (
    <Badge variant='secondary'>
      <BotIcon aria-hidden data-icon='inline-start' />
      Saved by an agent
    </Badge>
  ) : (
    <Badge variant='outline'>
      <UserIcon aria-hidden data-icon='inline-start' />
      Added by you
    </Badge>
  )
}

const mutationKey = ['owner', 'inbox-actions'] as const

/** The owner's review queue: publish, discard or delete what agents saved. */
export function InboxView({ count, items }: InboxViewProps) {
  const panel = useItemPanel()
  const hydrated = useHydrated()
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [confirming, setConfirming] = useState<{
    action: InboxRemoval
    ids: string[]
  } | null>(null)
  const { busy, error, reset, run } = useInboxAction({
    mutationKey,
    onDone: (_action, ids) => {
      setConfirming(null)
      deselect(ids)
    },
  })

  // Drop selections for items that are gone after a refresh.
  const selectedIds = items
    .filter(item => selected.has(item.id))
    .map(item => item.id)
  const allSelected = items.length > 0 && selectedIds.length === items.length

  function toggle(id: string, checked: boolean) {
    setSelected(current => {
      const next = new Set(current)
      if (checked) {
        next.add(id)
      } else {
        next.delete(id)
      }
      return next
    })
  }

  function deselect(ids: string[]) {
    setSelected(current => {
      const next = new Set(current)
      for (const id of ids) {
        next.delete(id)
      }
      return next
    })
  }

  /** Moves the drawer on from the item it just acted on. */
  function leaveActedItem(action: InboxAction) {
    const index = items.findIndex(item => item.id === panel.item)
    const next = index === -1 ? undefined : items[index + 1]
    if (panel.item) {
      deselect([panel.item])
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
        <ReviewEmpty title='Your inbox is empty.'>
          Items your agents save show up here.
        </ReviewEmpty>
      ) : (
        <>
          <div className='bg-background/95 sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 border-b py-2 backdrop-blur'>
            <label className='mr-auto flex items-center gap-2 text-sm'>
              <Checkbox
                checked={allSelected}
                disabled={busy}
                indeterminate={selectedIds.length > 0 && !allSelected}
                onCheckedChange={checked =>
                  setSelected(
                    new Set(checked ? items.map(item => item.id) : []),
                  )
                }
              />
              {selectedIds.length > 0
                ? `${selectedIds.length} selected`
                : 'Select all'}
            </label>
            <Button
              disabled={busy || selectedIds.length === 0}
              onClick={() => run('publish', selectedIds)}
              size='sm'
            >
              Publish selected
            </Button>
            <Button
              disabled={busy || selectedIds.length === 0}
              onClick={() =>
                setConfirming({ action: 'discard', ids: selectedIds })
              }
              size='sm'
              variant='destructive'
            >
              Discard selected
            </Button>
            <Button
              disabled={busy || selectedIds.length === 0}
              onClick={() =>
                setConfirming({ action: 'delete', ids: selectedIds })
              }
              size='sm'
              variant='outline'
            >
              Delete selected
            </Button>
          </div>

          {error && !confirming ? (
            <p className='text-destructive mb-3 text-sm' role='alert'>
              {error}
            </p>
          ) : null}

          <ul aria-label='Inbox items' className='flex flex-col gap-3'>
            {items.map(item => {
              const label = itemLabel(item)
              const { mask, ...panelLink } = itemPanelLink(item.id)
              return (
                <li
                  className='bg-card text-card-foreground flex gap-3 rounded-xl border p-3'
                  key={item.id}
                >
                  <Checkbox
                    aria-label={`Select ${label}`}
                    checked={selected.has(item.id)}
                    className='mt-1'
                    disabled={busy}
                    onCheckedChange={checked => toggle(item.id, checked)}
                  />
                  <Thumbnail item={item} />
                  <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <Link
                        className='leading-snug font-medium wrap-anywhere hover:underline'
                        {...panelLink}
                        // The browser follows a click before hydration, and
                        // only the unmasked URL opens the drawer.
                        mask={hydrated ? mask : undefined}
                      >
                        {label}
                      </Link>
                      <Origin origin={item.origin} />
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
                        rel='noopener noreferrer nofollow'
                        target='_blank'
                      >
                        {hostnameOf(item.sourceUrl)}
                      </a>
                    ) : null}
                    <div className='mt-1 flex flex-wrap gap-2'>
                      <Button
                        disabled={busy}
                        onClick={() => run('publish', [item.id])}
                        size='sm'
                      >
                        Publish
                      </Button>
                      <Link
                        className={buttonVariants({
                          size: 'sm',
                          variant: 'outline',
                        })}
                        // The form sits below the media on phones.
                        hash='edit'
                        params={{ id: item.id }}
                        search={{ edit: true }}
                        to='/items/$id'
                      >
                        Edit
                      </Link>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          setConfirming({ action: 'discard', ids: [item.id] })
                        }
                        size='sm'
                        variant='ghost'
                      >
                        Discard
                      </Button>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          setConfirming({ action: 'delete', ids: [item.id] })
                        }
                        size='sm'
                        variant='ghost'
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>

          {count > items.length ? (
            <p className='text-muted-foreground py-6 text-center text-sm'>
              Showing the newest {items.length} of {count}. Publish or discard
              these to see the rest.
            </p>
          ) : null}
        </>
      )}

      <InboxRemovalDialog
        action={confirming?.action ?? 'discard'}
        busy={busy}
        count={confirming?.ids.length ?? 0}
        error={error}
        onCancel={() => {
          setConfirming(null)
          reset()
        }}
        onConfirm={() => confirming && run(confirming.action, confirming.ids)}
        open={confirming !== null}
      />
      <ItemDrawer onActed={leaveActedItem} />
    </ReviewLayout>
  )
}
