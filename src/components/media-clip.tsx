import { cn } from 'cn'
import { useEffect, useRef } from 'react'
import { MediaBox } from '@/components/media-image'
import type { ItemFile } from '@/lib/items/model'
import { whenIdle } from '@/lib/when-idle'

/** How much of a clip must show for it to play. */
const IN_VIEW = 0.1

/** In seconds. Safari shows no frame of a paused clip without a start time. */
const FIRST_FRAME = 0.001

/**
 * Plays `video` while it is in view and pauses it when it leaves. With reduced
 * motion, or where the browser won't let it play, it only shows its first
 * frame; turning reduced motion on takes it back there. Someone who pauses it
 * with its controls keeps it paused, and can play it with reduced motion.
 * Returns a function that stops all this.
 */
function playInView(video: HTMLVideoElement) {
  // Followed here and not in React: a change must not forget who paused it.
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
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

  function pause() {
    if (!video.paused) {
      pausing = true
      video.pause()
    }
  }

  function update() {
    if (!inView) {
      pause()
    } else if (reducedMotion.matches) {
      showFirstFrame()
    } else if (!stopped && video.paused) {
      play()
    }
  }

  function onMotionChange() {
    if (reducedMotion.matches && !stopped) {
      pause()
      video.currentTime = FIRST_FRAME
    }
    update()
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
  reducedMotion.addEventListener('change', onMotionChange)
  return () => {
    observer.disconnect()
    video.removeEventListener('pause', onPause)
    video.removeEventListener('play', onPlay)
    document.removeEventListener('visibilitychange', update)
    reducedMotion.removeEventListener('change', onMotionChange)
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
  useEffect(() => {
    let stop: () => void = () => undefined
    const cancel = whenIdle(() => {
      if (video.current) {
        stop = playInView(video.current)
      }
    })
    return () => {
      cancel()
      stop()
    }
  }, [])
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
        src={`${clip.url}#t=${FIRST_FRAME}`}
        width={clip.width ?? undefined}
      />
    </MediaBox>
  )
}
