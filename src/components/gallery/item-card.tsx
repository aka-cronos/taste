import { Link } from '@tanstack/react-router'
import { LinkIcon } from 'lucide-react'
import { itemPanelLink } from '@/components/gallery/item-panel'
import { ShareButton } from '@/components/gallery/share-button'
import { Badge } from '@/components/ui/badge'
import type { GalleryImage, GalleryItem } from '@/lib/items/model'
import { creditRepeatsSource, hostnameOf, itemLabel } from '@/lib/items/model'

function CardImage({ alt, image }: { alt: string; image: GalleryImage }) {
  return (
    <div className='@container'>
      <img
        alt={alt}
        className='bg-muted block h-auto max-h-[150cqw] w-full object-cover object-center'
        decoding='async'
        height={image.height ?? undefined}
        loading='lazy'
        src={image.previewUrl ?? image.url}
        width={image.width ?? undefined}
      />
    </div>
  )
}

function ImageBody({ item }: { item: GalleryItem }) {
  return item.image ? (
    <CardImage alt={itemLabel(item)} image={item.image} />
  ) : (
    // Every file is a video, which cards can't show yet (#77).
    <p className='p-3 leading-snug font-medium wrap-anywhere'>
      {itemLabel(item)}
    </p>
  )
}

function LinkBody({ item }: { item: GalleryItem }) {
  return (
    <>
      {item.image ? <CardImage alt='' image={item.image} /> : null}
      <div className='flex flex-col gap-1.5 p-3'>
        <p className='leading-snug font-medium wrap-anywhere'>
          {itemLabel(item)}
        </p>
        {item.title && item.description ? (
          <p className='text-muted-foreground line-clamp-3 text-sm'>
            {item.description}
          </p>
        ) : null}
        {item.sourceUrl ? (
          <p className='text-muted-foreground flex items-center gap-1 text-xs'>
            <LinkIcon aria-hidden className='size-3 shrink-0' />
            <span className='truncate'>{hostnameOf(item.sourceUrl)}</span>
          </p>
        ) : null}
      </div>
    </>
  )
}

function NoteBody({ item }: { item: GalleryItem }) {
  const text = item.note || item.description
  return (
    <div className='flex flex-col gap-2 p-4'>
      {item.title ? (
        <p className='leading-snug font-medium wrap-anywhere'>{item.title}</p>
      ) : null}
      {text ? (
        <p className='line-clamp-12 text-sm wrap-anywhere whitespace-pre-line'>
          {text}
        </p>
      ) : null}
    </div>
  )
}

const BODIES = { image: ImageBody, link: LinkBody, note: NoteBody } as const

/**
 * One item in the gallery grid. Opens the item in the Item panel of the route
 * it is on. Items the owner lists elsewhere may be in the inbox: those say so
 * and, being private, can't be shared.
 * The Share button shows on hover or keyboard focus; touch screens have no
 * hover, so they share from the drawer instead.
 */
export function ItemCard({ item }: { item: GalleryItem }) {
  const Body = BODIES[item.type]
  const inInbox = 'status' in item && item.status === 'inbox'
  // Link cards already show the source's hostname inside the card.
  const showCredit =
    item.credit && !(item.type === 'link' && creditRepeatsSource(item))
  return (
    <article className='group/card relative'>
      <Link
        aria-label={itemLabel(item)}
        className='bg-card text-card-foreground focus-visible:ring-ring/50 hover:border-foreground/30 data-[status=active]:border-foreground/50 block overflow-hidden rounded-xl border transition-colors outline-none focus-visible:ring-3'
        {...itemPanelLink(item.id)}
      >
        <Body item={item} />
      </Link>
      {inInbox ? (
        <Badge
          className='pointer-events-none absolute top-2 left-2'
          variant='secondary'
        >
          Inbox
        </Badge>
      ) : null}
      {inInbox ? null : (
        // A sibling of the link: buttons can't nest inside links.
        <div className='pointer-events-none absolute top-2 right-2 flex opacity-0 transition-opacity group-focus-within/card:pointer-events-auto group-focus-within/card:opacity-100 group-hover/card:pointer-events-auto group-hover/card:opacity-100 has-focus-visible:pointer-events-auto has-focus-visible:opacity-100 [@media(hover:none)]:hidden'>
          <ShareButton item={item} size='icon-sm' variant='secondary' />
        </div>
      )}
      {showCredit && item.credit ? (
        <p className='text-muted-foreground mt-1 truncate px-1 text-xs'>
          {item.credit.label}
        </p>
      ) : null}
    </article>
  )
}
