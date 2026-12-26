import { Link } from '@tanstack/react-router'
import { cn } from 'cn'
import { ArrowLeftIcon, ExternalLinkIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { ShareButton } from '@/components/gallery/share-button'
import { showToast } from '@/components/lazy-toaster'
import { MediaImage } from '@/components/media-image'
import { Button } from '@/components/ui/button'
import type { GalleryItem } from '@/lib/items/model'
import { creditRepeatsSource, hostnameOf, itemLabel } from '@/lib/items/model'

const EXTERNAL = { rel: 'noopener noreferrer nofollow', target: '_blank' }

function fileSize(bytes: number) {
  return bytes < 1_000_000
    ? `${Math.ceil(bytes / 1000)} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`
}

/**
 * The box of an image whose size is stored: that size, scaled down to fit, so
 * it is right before the image loads.
 */
const SIZED_BOX =
  'aspect-(--image-ratio) w-[min(var(--image-width),80svh*var(--image-ratio))]'

function Media({ item }: { item: GalleryItem }) {
  const [shown, setShown] = useState<'display' | 'loading' | 'original'>(
    'display',
  )
  if (item.type === 'note') {
    return (
      <div className='bg-card rounded-xl border p-6 sm:p-10'>
        <p className='text-lg leading-relaxed wrap-anywhere whitespace-pre-line'>
          {item.note || item.description}
        </p>
      </div>
    )
  }
  if (!item.image) {
    return null
  }
  const { displayUrl, height, originalBytes, url, width } = item.image
  const sized = Boolean(height && width)
  const loading = shown === 'loading'
  const image = (
    <MediaImage
      alt={item.type === 'image' ? itemLabel(item) : ''}
      boxClassName={cn(
        'mx-auto max-w-full self-start rounded-xl',
        sized ? SIZED_BOX : 'w-fit',
      )}
      className={
        sized
          ? 'size-full object-contain'
          : 'h-auto max-h-[80svh] w-auto max-w-full'
      }
      image={item.image}
      onError={() => {
        if (loading) {
          setShown('display')
          showToast('error', 'Could not load the original.')
        }
      }}
      onLoad={() => {
        if (loading) {
          setShown('original')
        }
      }}
      src={shown === 'display' ? (displayUrl ?? url) : url}
    />
  )
  // A link's cover opens the link, like the "Open link" button does. The
  // link hugs the image: as a grid item it would otherwise stretch to the
  // row's height and width, so a click beside a tall editor opened the link.
  const media =
    item.type === 'link' && item.sourceUrl ? (
      <a
        className='mx-auto block w-fit max-w-full self-start'
        href={item.sourceUrl}
        tabIndex={-1}
        {...EXTERNAL}
      >
        {image}
      </a>
    ) : (
      image
    )
  if (!displayUrl) {
    return media
  }
  return (
    <div className='flex w-full min-w-0 flex-col items-center gap-3 self-start'>
      {media}
      {shown === 'original' ? null : (
        <Button
          disabled={loading}
          focusableWhenDisabled
          onClick={() => setShown('loading')}
          variant='secondary'
        >
          {loading
            ? 'Loading original…'
            : `Load original${originalBytes ? ` (${fileSize(originalBytes)})` : ''}`}
        </Button>
      )}
    </div>
  )
}

function CreditLine({ item }: { item: GalleryItem }) {
  const { sourceUrl } = item
  // Without an author the source row says it all.
  const credit = creditRepeatsSource(item) ? null : item.credit
  if (!(credit || sourceUrl)) {
    return null
  }
  return (
    <dl className='grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm'>
      {credit ? (
        <>
          <dt className='text-muted-foreground'>Credit</dt>
          <dd className='min-w-0 truncate'>
            {credit.url ? (
              <a
                className='underline underline-offset-4'
                href={credit.url}
                {...EXTERNAL}
              >
                {credit.label}
              </a>
            ) : (
              credit.label
            )}
          </dd>
        </>
      ) : null}
      {sourceUrl ? (
        <>
          <dt className='text-muted-foreground'>Source</dt>
          <dd className='min-w-0 truncate'>
            <a
              className='underline underline-offset-4'
              href={sourceUrl}
              {...EXTERNAL}
            >
              {hostnameOf(sourceUrl)}
            </a>
          </dd>
        </>
      ) : null}
    </dl>
  )
}

/**
 * An item shown large, with its text, tags and credit. The `page` variant is
 * the full item page; the `drawer` variant stacks into one column and leaves
 * the title to the drawer's header. Published items get a Share button;
 * inbox items are private and never do.
 */
export function ItemDetail({
  item,
  editor,
  published,
  variant = 'page',
}: {
  item: GalleryItem
  editor?: ReactNode
  published: boolean
  variant?: 'page' | 'drawer'
}) {
  const page = variant === 'page'
  const showDescription = item.type !== 'note' || Boolean(item.note)
  const openLink = item.type === 'link' && item.sourceUrl
  const article = (
    <article
      className={
        page
          ? 'grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-10'
          : 'flex flex-col gap-6'
      }
    >
      <Media item={item} key={item.id} />
      <div className='flex min-w-0 flex-col gap-4'>
        {page && item.title ? (
          <h1 className='font-heading text-2xl font-semibold tracking-tight wrap-anywhere'>
            {item.title}
          </h1>
        ) : null}
        {showDescription && item.description ? (
          <p className='wrap-anywhere'>{item.description}</p>
        ) : null}
        {item.type !== 'note' && item.note ? (
          <p className='text-muted-foreground border-l-2 pl-3 text-sm wrap-anywhere whitespace-pre-line'>
            {item.note}
          </p>
        ) : null}
        {openLink || published ? (
          <div className='flex flex-wrap items-center gap-2'>
            {openLink ? (
              <a
                className='bg-primary text-primary-foreground hover:bg-primary/80 inline-flex h-9 w-fit items-center gap-1.5 rounded-lg px-3 text-sm font-medium'
                href={openLink}
                {...EXTERNAL}
              >
                Open link
                <ExternalLinkIcon aria-hidden className='size-4' />
              </a>
            ) : null}
            {published ? (
              <ShareButton item={item} size='icon-lg' variant='outline' />
            ) : null}
          </div>
        ) : null}
        {item.tags.length > 0 ? (
          <ul aria-label='Tags' className='flex flex-wrap gap-1.5'>
            {item.tags.map(tag => (
              <li
                className='bg-secondary text-secondary-foreground rounded-full px-2.5 py-0.5 text-xs'
                key={tag}
              >
                {tag}
              </li>
            ))}
          </ul>
        ) : null}
        <CreditLine item={item} />
        {editor}
      </div>
    </article>
  )
  if (!page) {
    return article
  }
  return (
    <main className='mx-auto max-w-6xl px-4 py-6'>
      <Link
        className='text-muted-foreground hover:text-foreground mb-6 inline-flex items-center gap-1.5 text-sm'
        to='/'
      >
        <ArrowLeftIcon aria-hidden className='size-4' />
        Gallery
      </Link>
      {article}
    </main>
  )
}
