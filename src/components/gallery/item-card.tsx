import { Link } from '@tanstack/react-router'
import { LinkIcon } from 'lucide-react'
import { ShareButton } from '@/components/gallery/share-button'
import type { GalleryImage, GalleryItem } from '@/lib/items/model'
import { creditRepeatsSource, hostnameOf, itemLabel } from '@/lib/items/model'

/**
 * Shows `/items/<id>` in the address bar while the item is open in the
 * gallery drawer. A reload or a direct visit opens the full item page.
 */
export function itemMask(id: string) {
  return { params: { id }, to: '/items/$id', unmaskOnReload: true } as const
}

/**
 * Caps the image at a 2:3 portrait ratio: taller images are cropped around
 * their center, so one tall card can't stretch a gallery column. The item
 * detail still shows the whole image.
 */
function CardImage({ alt, image }: { alt: string; image: GalleryImage }) {
  return (
    <div className='@container'>
      <img
        alt={alt}
        className='bg-muted block h-auto max-h-[150cqw] w-full object-cover'
        decoding='async'
        height={image.height ?? undefined}
        loading='lazy'
        src={image.url}
        width={image.width ?? undefined}
      />
    </div>
  )
}

function ImageBody({ item }: { item: GalleryItem }) {
  return item.image ? (
    <CardImage alt={itemLabel(item)} image={item.image} />
  ) : null
}

function LinkBody({ item }: { item: GalleryItem }) {
  return (
    <>
      {item.image ? <CardImage alt='' image={item.image} /> : null}
      <div className='flex flex-col gap-1.5 p-3'>
        <p className='leading-snug font-medium [overflow-wrap:anywhere]'>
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
        <p className='leading-snug font-medium [overflow-wrap:anywhere]'>
          {item.title}
        </p>
      ) : null}
      {text ? (
        <p className='line-clamp-[12] text-sm [overflow-wrap:anywhere] whitespace-pre-line'>
          {text}
        </p>
      ) : null}
    </div>
  )
}

const BODIES = { image: ImageBody, link: LinkBody, note: NoteBody } as const

/**
 * One item in the gallery grid, which only shows published items. Opens the
 * item in the gallery drawer, with the item page's URL in the address bar.
 * Its Share button shows on hover or keyboard focus; touch screens have no
 * hover, so they share from the drawer instead.
 */
export function ItemCard({ item }: { item: GalleryItem }) {
  const Body = BODIES[item.type]
  // Link cards already show the source's hostname inside the card.
  const showCredit =
    item.credit && !(item.type === 'link' && creditRepeatsSource(item))
  return (
    <article className='group/card relative mb-3 inline-block w-full break-inside-avoid align-top sm:mb-4'>
      <Link
        aria-label={itemLabel(item)}
        className='bg-card text-card-foreground focus-visible:ring-ring/50 hover:border-foreground/30 data-[status=active]:border-foreground/50 block overflow-hidden rounded-xl border transition-colors outline-none focus-visible:ring-3'
        mask={itemMask(item.id)}
        // Preloading would reload the gallery, not the item.
        resetScroll={false}
        search={search => ({ ...search, add: undefined, item: item.id })}
        to='/'
      >
        <Body item={item} />
      </Link>
      {/* A sibling of the link: buttons can't nest inside links. */}
      <ShareButton
        className='pointer-events-none absolute top-2 right-2 opacity-0 shadow-sm transition-opacity group-focus-within/card:pointer-events-auto group-focus-within/card:opacity-100 group-hover/card:pointer-events-auto group-hover/card:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 [@media(hover:none)]:hidden'
        item={item}
        size='icon-sm'
        variant='secondary'
      />
      {showCredit && item.credit ? (
        <p className='text-muted-foreground mt-1 truncate px-1 text-xs'>
          {item.credit.label}
        </p>
      ) : null}
    </article>
  )
}
