import { cn } from 'cn'
import type { KeyboardEvent } from 'react'
import { useEffect, useState } from 'react'
import { PlayMark } from '@/components/gallery/media-marks'
import { showToast } from '@/components/lazy-toaster'
import { MediaClip } from '@/components/media-clip'
import { MediaImage } from '@/components/media-image'
import { Button } from '@/components/ui/button'
import type { CarouselApi } from '@/components/ui/carousel'
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from '@/components/ui/carousel'
import type { GalleryItem, ItemFile } from '@/lib/items/model'
import { itemFiles, itemLabel } from '@/lib/items/model'
import { itemVideoLink } from '@/lib/items/video-link'

/** For links to other sites. */
export const EXTERNAL = {
  rel: 'noopener noreferrer nofollow',
  target: '_blank',
}

function fileSize(bytes: number) {
  return bytes < 1_000_000
    ? `${Math.ceil(bytes / 1000)} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`
}

/**
 * How large a file shows. When its size is stored, its box has that size,
 * scaled down to fit, so it is right before the file loads. Files in a carousel
 * are lower, to keep the item's text in view under them.
 */
const SIZES = {
  alone: {
    box: 'aspect-(--image-ratio) w-[min(var(--image-width),80svh*var(--image-ratio))]',
    unsized: 'max-h-[80svh]',
  },
  slide: {
    box: 'aspect-(--image-ratio) w-[min(var(--image-width),50svh*var(--image-ratio))]',
    unsized: 'max-h-[50svh]',
  },
} as const

function sizeClasses(
  { height, width }: ItemFile,
  size: keyof typeof SIZES,
): { boxClassName: string; className: string } {
  const { box, unsized } = SIZES[size]
  const sized = Boolean(height && width)
  return {
    boxClassName: cn(
      'mx-auto max-w-full self-start rounded-xl',
      sized ? box : 'w-fit',
    ),
    className: sized
      ? 'size-full object-contain'
      : cn('h-auto w-auto max-w-full', unsized),
  }
}

/** Where an image leads, and whether that is a video. */
interface ImageLink {
  href: string
  video: boolean
}

/** An image, with a button for the original when it shows a lighter version. */
function DetailImage({
  alt,
  fetchPriority,
  file,
  link,
  loading: loadingMode,
  previewed = false,
  size,
}: {
  alt: string
  fetchPriority?: 'low'
  file: ItemFile
  link?: ImageLink
  loading?: 'eager' | 'lazy'
  /** Shows the version its card has until this one loads. */
  previewed?: boolean
  size: keyof typeof SIZES
}) {
  const [shown, setShown] = useState<'display' | 'loading' | 'original'>(
    'display',
  )
  const { displayUrl, originalBytes, previewUrl, url } = file
  const loading = shown === 'loading'
  const image = (
    <MediaImage
      alt={alt}
      {...sizeClasses(file, size)}
      fetchPriority={fetchPriority}
      image={file}
      loading={loadingMode}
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
      preview={previewed ? (previewUrl ?? url) : undefined}
      src={shown === 'display' ? (displayUrl ?? url) : url}
    />
  )
  // The link hugs the image: as a grid item it would otherwise stretch to the
  // row's height and width, so a click beside a tall editor opened the link.
  const media = link ? (
    <a
      className='relative mx-auto block w-fit max-w-full self-start'
      href={link.href}
      tabIndex={-1}
      {...EXTERNAL}
    >
      {image}
      {link.video ? <PlayMark /> : null}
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

/** The height of a clip's own controls, at most half of the clip. */
const CONTROLS_HEIGHT = 72

/** Whether a press lands on a clip's controls, such as its timeline. */
function onClipControls(event: MouseEvent | TouchEvent) {
  const { target } = event
  const point = 'touches' in event ? event.touches[0] : event
  if (!(target instanceof HTMLVideoElement && point)) {
    return false
  }
  const { bottom, height } = target.getBoundingClientRect()
  return point.clientY > bottom - Math.min(CONTROLS_HEIGHT, height / 2)
}

/**
 * Several files, one at a time. Dragging the linked cover moves the carousel:
 * Embla cancels the link's own drag and the click that ends a swipe.
 */
function MediaCarousel({
  coverLink,
  files,
  label,
  previewCover,
}: {
  /** Where the first file leads, when it is an image. */
  coverLink?: ImageLink
  files: ItemFile[]
  label: string
  previewCover: boolean
}) {
  const [api, setApi] = useState<CarouselApi>()
  const [selected, setSelected] = useState(0)
  useEffect(() => {
    if (!api) {
      return
    }
    const update = () => setSelected(api.selectedScrollSnap())
    update()
    api.on('select', update).on('reInit', update)
    return () => {
      api.off('select', update).off('reInit', update)
    }
  }, [api])

  function onKeyDownCapture(event: KeyboardEvent) {
    // On a clip, the arrows belong to its controls.
    if (event.target instanceof HTMLVideoElement) {
      return
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      api?.scrollPrev()
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      api?.scrollNext()
    }
  }

  return (
    <Carousel
      aria-label='Files'
      className='w-full min-w-0 self-start'
      // Sideways swipes move the carousel, not the drawer around it.
      data-base-ui-swipe-ignore='x'
      onKeyDownCapture={onKeyDownCapture}
      opts={{
        breakpoints: { '(prefers-reduced-motion: reduce)': { duration: 0 } },
        watchDrag: (_api, event) => !onClipControls(event),
      }}
      setApi={setApi}
    >
      <div className='relative'>
        <CarouselContent className='touch-pan-y items-center'>
          {files.map((file, index) => (
            <CarouselItem
              aria-label={`${index + 1} of ${files.length}`}
              inert={index !== selected}
              key={file.url}
            >
              {file.kind === 'video' ? (
                <MediaClip
                  {...sizeClasses(file, 'slide')}
                  clip={file}
                  controls
                  label={label}
                />
              ) : (
                <DetailImage
                  alt={label}
                  // The neighbors load too, after the one on screen.
                  fetchPriority={index === selected ? undefined : 'low'}
                  file={file}
                  link={index === 0 ? coverLink : undefined}
                  loading={Math.abs(index - selected) > 1 ? 'lazy' : 'eager'}
                  previewed={previewCover && index === 0}
                  size='slide'
                />
              )}
            </CarouselItem>
          ))}
        </CarouselContent>
        <CarouselPrevious className='left-2' variant='secondary' />
        <CarouselNext className='right-2' variant='secondary' />
      </div>
      <div className='mt-2 flex justify-center'>
        {files.map((file, index) => (
          <Button
            aria-current={index === selected}
            aria-label={`Show file ${index + 1}`}
            key={file.url}
            onClick={() => api?.scrollTo(index)}
            size='icon-xs'
            variant='ghost'
          >
            <span
              className={cn(
                'size-2 rounded-full transition-colors',
                index === selected ? 'bg-foreground' : 'bg-foreground/25',
              )}
            />
          </Button>
        ))}
      </div>
    </Carousel>
  )
}

/**
 * What an item shows large: a note's text, its one file, or a carousel of all
 * of them. The cover of a link opens the link, like the button under it does.
 */
export function ItemMedia({
  item,
  previewCover = false,
}: {
  item: GalleryItem
  /** The cover's preview is likely on screen, so it can show first. */
  previewCover?: boolean
}) {
  if (item.type === 'note') {
    return (
      <div className='bg-card rounded-xl border p-6 sm:p-10'>
        <p className='text-lg leading-relaxed wrap-anywhere whitespace-pre-line'>
          {item.note || item.description}
        </p>
      </div>
    )
  }
  const files = itemFiles(item)
  const [file] = files
  const label = itemLabel(item)
  if (!file) {
    return null
  }
  const isLink = item.type === 'link'
  const coverLink =
    isLink && item.sourceUrl
      ? { href: item.sourceUrl, video: itemVideoLink(item) !== null }
      : undefined
  if (files.length > 1) {
    return (
      <MediaCarousel
        coverLink={coverLink}
        files={files}
        label={label}
        previewCover={previewCover}
      />
    )
  }
  if (file.kind === 'video') {
    return (
      <MediaClip
        {...sizeClasses(file, 'alone')}
        clip={file}
        controls
        label={label}
      />
    )
  }
  return (
    <DetailImage
      alt={isLink ? '' : label}
      file={file}
      link={coverLink}
      previewed={previewCover}
      size='alone'
    />
  )
}
