import { cn } from 'cn'
import type { ComponentProps, ReactNode } from 'react'
import { useCallback, useState } from 'react'
import type { GalleryImage } from '@/lib/items/model'

declare module 'react' {
  interface CSSProperties {
    '--image-placeholder'?: string
    '--image-ratio'?: number
    '--image-width'?: string
  }
}

/**
 * The grey box around a file. When the size of the file is stored, the box has
 * it in `--image-ratio` and `--image-width`, for views that size the box
 * themselves.
 */
export function MediaBox({
  children,
  className,
  file: { height, placeholder, width },
}: {
  children: ReactNode
  className?: string
  file: GalleryImage
}) {
  return (
    <div
      className={cn('bg-muted relative overflow-hidden', className)}
      style={{
        '--image-placeholder': placeholder && `url("${placeholder}")`,
        '--image-ratio': height && width ? width / height : undefined,
        '--image-width': width ? `${width}px` : undefined,
      }}
    >
      {children}
    </div>
  )
}

/**
 * Follows how far the browser is with an `<img>`: null until it is known, as on
 * the server. Spread `events` on the image. A new `src` starts over.
 */
function useImageState(src: string | undefined) {
  const [known, setKnown] = useState<{
    src: string | undefined
    state: 'failed' | 'loading' | 'ready'
  } | null>(null)
  // Runs when the image mounts and when its source changes. The load event may
  // have fired before React was listening.
  const ref = useCallback(
    (img: HTMLImageElement | null) => {
      if (img) {
        setKnown({ src, state: img.complete ? 'ready' : 'loading' })
      }
    },
    [src],
  )
  return {
    events: {
      onError: () => setKnown({ src, state: 'failed' }),
      onLoad: () => setKnown({ src, state: 'ready' }),
      ref,
    },
    state: known?.src === src ? known?.state : null,
  }
}

/**
 * One of an item's images. While it loads, its box shows the blurred
 * placeholder, or plain grey when there is none; then the image fades in.
 * A `preview` takes the place of the placeholder as soon as it is there, and
 * stays if the image fails.
 *
 * The server can't tell whether the image has loaded, so it leaves it
 * uncovered: one that loads before hydration shows at once. In the browser, one
 * still loading hides, to fade in when it is ready.
 */
export function MediaImage({
  alt,
  boxClassName,
  className,
  fetchPriority,
  image,
  loading,
  onError,
  onLoad,
  preview,
  src,
}: Pick<
  ComponentProps<'img'>,
  'alt' | 'className' | 'fetchPriority' | 'loading' | 'onError' | 'onLoad'
> & {
  /** The box around the image, which its placeholder fills. */
  boxClassName?: string
  image: GalleryImage
  /**
   * A lighter version that the browser likely has already, for a box with its
   * own size.
   */
  preview?: string
  /** The version of `image` to show. */
  src: string
}) {
  const { height, placeholder, width } = image
  const main = useImageState(src)
  const under = useImageState(preview)
  const hasPreview = preview !== undefined && preview !== src
  const previewed = hasPreview && under.state === 'ready'
  const hidden =
    main.state === 'loading' || (main.state === 'failed' && previewed)
  return (
    <MediaBox className={boxClassName} file={image}>
      {placeholder && !previewed ? (
        <div
          aria-hidden
          // Scaled up, so the blur's soft edges fall outside the box.
          className='absolute inset-0 scale-110 bg-(image:--image-placeholder) bg-cover bg-center blur-md'
          data-placeholder
        />
      ) : null}
      {hasPreview ? (
        // biome-ignore lint/correctness/useImageSize: its box sizes it
        <img
          alt=''
          className={cn(
            'absolute inset-0',
            className,
            previewed || 'opacity-0',
          )}
          // It is there from the first frame when the browser has it.
          decoding='sync'
          src={preview}
          {...under.events}
        />
      ) : null}
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: load and error come from the browser, not from a user */}
      <img
        alt={alt}
        className={cn(
          'relative block',
          hidden && 'opacity-0',
          main.state &&
            !hidden &&
            'transition-opacity duration-200 motion-reduce:transition-none',
          // Its own background keeps the placeholder from showing through. Over
          // the preview it would flash before the image is decoded.
          main.state && !(hidden || previewed) && 'bg-muted',
          className,
        )}
        decoding='async'
        fetchPriority={fetchPriority}
        height={height ?? undefined}
        loading={loading}
        onError={event => {
          main.events.onError()
          onError?.(event)
        }}
        onLoad={event => {
          main.events.onLoad()
          onLoad?.(event)
        }}
        ref={main.events.ref}
        src={src}
        width={width ?? undefined}
      />
    </MediaBox>
  )
}
