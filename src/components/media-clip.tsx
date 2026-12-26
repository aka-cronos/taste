import { cn } from 'cn'
import { useEffect, useRef } from 'react'
import { MediaBox } from '@/components/media-image'
import { useMediaQuery } from '@/hooks/use-media-query'
import type { ItemFile } from '@/lib/items/model'
import { whenIdle } from '@/lib/when-idle'

/** How much of a clip must show for it to play. */
const IN_VIEW = 0.1

/**
 * Plays `video` while it is in view and pauses it when it leaves. With `still`,
 * or where the browser won't let it play, it only shows its first frame.
 * Someone who pauses it with its controls keeps it paused. Returns a function
 * that stops all this.
 */
function playInView(video: HTMLVideoElement, still: boolean) {
  let inView = false
  let pausing = false
  let stopped = false

  function showFirstFrame() {
    video.preload = 'metadata'
  }

  async function play() {
    try {
      await video.play()
    } catch (error) {
      // Phones refuse in low power mode. Leaving mid-load aborts it too, but
      // then there is nothing to show.
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        showFirstFrame()
      }
    }
  }

  function update() {
    if (!inView) {
      if (!video.paused) {
        pausing = true
        video.pause()
      }
    } else if (still) {
      showFirstFrame()
    } else if (!stopped && video.paused) {
      play()
    }
  }

  function onPause() {
    // Phones pause clips on their own when the page goes to the background.
    stopped = !(pausing || document.hidden)
    pausing = false
  }

  function onPlay() {
    stopped = false
  }

  const observer = new IntersectionObserver(
    entries => {
      inView = entries.at(-1)?.isIntersecting ?? false
      update()
    },
    { threshold: IN_VIEW },
  )
  observer.observe(video)
  video.addEventListener('pause', onPause)
  video.addEventListener('play', onPlay)
  document.addEventListener('visibilitychange', update)
  return () => {
    observer.disconnect()
    video.removeEventListener('pause', onPause)
    video.removeEventListener('play', onPlay)
    document.removeEventListener('visibilitychange', update)
  }
}

/**
 * One of an item's clips: muted, looped, and playing only while it is in view.
 * People who prefer reduced motion get its first frame.
 *
 * Nothing of it downloads until the page has loaded, so clips never compete
 * with the images of the first screen. Until then its box is plain grey, with
 * the size of the clip in the same variables as `MediaImage`.
 */
export function MediaClip({
  boxClassName,
  className,
  clip,
  controls = false,
  label,
}: {
  /** The box around the clip. */
  boxClassName?: string
  className?: string
  clip: ItemFile
  controls?: boolean
  /** Names the clip, unless what is around it does. */
  label?: string
}) {
  const video = useRef<HTMLVideoElement>(null)
  // Still until the browser says otherwise.
  const still = useMediaQuery('(prefers-reduced-motion: reduce)', true)
  useEffect(() => {
    let stop: () => void = () => undefined
    const cancel = whenIdle(() => {
      if (video.current) {
        stop = playInView(video.current, still)
      }
    })
    return () => {
      cancel()
      stop()
    }
  }, [still])
  return (
    <MediaBox className={boxClassName} file={clip}>
      <video
        aria-label={label}
        className={cn('block', className)}
        controls={controls}
        height={clip.height ?? undefined}
        loop
        muted
        playsInline
        preload='none'
        ref={video}
        // Safari shows no frame of a paused clip without a start time.
        src={`${clip.url}#t=0.001`}
        width={clip.width ?? undefined}
      />
    </MediaBox>
  )
}
