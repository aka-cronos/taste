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
  // Runs when the image mounts and when its source changes. The load or error
  // event may have fired before React was listening. A failed image is complete
  // too, but has no size.
  const ref = useCallback(
    (img: HTMLImageElement | null) => {
      if (img) {
        const settled = img.naturalWidth > 0 ? 'ready' : 'failed'
        setKnown({ src, state: img.complete ? settled : 'loading' })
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

/** How an image looks over the placeholder, or over a preview that shows. */
function imageLook(
  state: ReturnType<typeof useImageState>['state'],
  previewed: boolean,
) {
  if (state === 'loading' || (state === 'failed' && previewed)) {
    return 'opacity-0'
  }
  return (
    state &&
    cn(
      'transition-opacity duration-200 motion-reduce:transition-none',
      // Its own background keeps the placeholder from showing through. Over the
      // preview it would flash before the image is decoded.
      previewed || 'bg-muted',
    )
  )
}

/**
 * One of an item's images. While it loads, its box shows the blurred
 * placeholder, or plain grey when there is none; then the image fades in.
 * A `preview` takes the place of the placeholder as soon as it is there. It
 * hides once the image has faded in over it, and stays if the image fails.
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
   * A lighter version that the browser likely has already. When the size of
   * `image` is not stored, the box takes the preview's and keeps it.
   */
  preview?: string
  /** The version of `image` to show. */
  src: string
}) {
  const { height, placeholder, width } = image
  const main = useImageState(src)
  const under = useImageState(preview)
  // An image that loads before its preview has no use for it. Showing it later
  // would resize a box without a stored size.
  const hasPreview =
    preview !== undefined &&
    preview !== src &&
    (main.state !== 'ready' || under.state === 'ready')
  const previewed = hasPreview && under.state === 'ready'
  // Without a stored size, one image in the flow gives the box its size. A
  // preview that shows keeps that role, and the image fills the box it made:
  // the two can differ in size, so changing roles would shift the layout.
  const previewSizes = previewed && !(height && width)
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
        // biome-ignore lint/correctness/useImageSize: its box sizes it, or its own size does
        <img
          alt=''
          className={cn(
            previewSizes ? 'relative block' : 'absolute inset-0',
            className,
            previewed || 'opacity-0',
            // A translucent image must not show it underneath. It still sizes
            // the box, and waits for the fade: hiding any earlier would let the
            // grey box through. CSS does the waiting, so nothing depends on a
            // transition that may never run.
            previewed &&
              main.state === 'ready' &&
              'opacity-0 transition-opacity delay-200 duration-0 motion-reduce:transition-none',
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
          imageLook(main.state, previewed),
          className,
          previewSizes && 'absolute inset-0 size-full object-contain',
        )}
        // Over a preview, it is painted in the frame that shows it. Still decoding
        // when the preview hides, it would let the grey box flash.
        decoding={previewed ? 'sync' : 'async'}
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
