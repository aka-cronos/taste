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
 * One of an item's images. While it loads, its box shows the blurred
 * placeholder, or plain grey when there is none; then the image fades in.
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
  src,
}: Pick<
  ComponentProps<'img'>,
  'alt' | 'className' | 'fetchPriority' | 'loading' | 'onError' | 'onLoad'
> & {
  /** The box around the image, which its placeholder fills. */
  boxClassName?: string
  image: GalleryImage
  /** The version of `image` to show. */
  src: string
}) {
  const { height, placeholder, width } = image
  const [checked, setChecked] = useState<{
    ready: boolean
    src: string
  } | null>(null)
  // Runs when the image mounts and when its source changes. The load event may
  // have fired before React was listening.
  const check = useCallback(
    (img: HTMLImageElement | null) => {
      if (img) {
        setChecked({ ready: img.complete, src })
      }
    },
    [src],
  )
  const ready = checked?.src === src ? checked.ready : null
  return (
    <MediaBox className={boxClassName} file={image}>
      {placeholder ? (
        <div
          aria-hidden
          // Scaled up, so the blur's soft edges fall outside the box.
          className='absolute inset-0 scale-110 bg-(image:--image-placeholder) bg-cover bg-center blur-md'
          data-placeholder
        />
      ) : null}
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: load and error come from the browser, not from a user */}
      <img
        alt={alt}
        className={cn(
          'relative block',
          ready === false && 'opacity-0',
          // Its own background keeps the placeholder from showing through.
          ready &&
            'bg-muted transition-opacity duration-200 motion-reduce:transition-none',
          className,
        )}
        decoding='async'
        fetchPriority={fetchPriority}
        height={height ?? undefined}
        loading={loading}
        onError={event => {
          setChecked({ ready: true, src })
          onError?.(event)
        }}
        onLoad={event => {
          setChecked({ ready: true, src })
          onLoad?.(event)
        }}
        ref={check}
        src={src}
        width={width ?? undefined}
      />
    </MediaBox>
  )
}
