import { cn } from 'cn'
import { useEffect, useRef, useState } from 'react'
import { PlayGlyph } from '@/components/gallery/media-marks'
import { MediaBox } from '@/components/media-image'
import { Button } from '@/components/ui/button'
import type { ItemFile } from '@/lib/items/model'
import { whenIdle } from '@/lib/when-idle'

/** How much of a clip must show for it to play. */
const IN_VIEW = 0.1

/** In seconds. Safari shows no frame of a paused clip without a start time. */
const FIRST_FRAME = 0.001

/**
 * Plays `video` while it is in view and pauses it when it leaves, once the page
 * has loaded. With reduced motion, or where the browser won't let it play, it
 * only shows its first frame; turning reduced motion on takes it back there.
 *
 * `onWaiting` tells whether the clip is waiting for the viewer to play it: it
 * can't start on its own, or they paused it. One that is about to play, or out
 * of view, is not. `toggle` does what the viewer asks for: it plays a clip that
 * waits, also with reduced motion, and any other stays paused until the next
 * `toggle`. `stop` ends all this.
 */
function playInView(
  video: HTMLVideoElement,
  onWaiting: (waiting: boolean) => void,
) {
  // Followed here and not in React: a change must not forget who paused it.
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let inView = false
  let pausing = false
  let stopped = false
  let waiting = false

  function setWaiting(next: boolean) {
    waiting = next
    onWaiting(next)
  }

  function waitForViewer() {
    // Enough to show its first frame.
    video.preload = 'metadata'
    setWaiting(true)
  }

  async function play() {
    try {
      await video.play()
    } catch (error) {
      // Phones refuse in low power mode. Leaving mid-load aborts it too, but
      // then there is nothing to show.
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        waitForViewer()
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
      if (video.paused) {
        waitForViewer()
      }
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
    if (stopped) {
      waitForViewer()
    }
  }

  function onPlay() {
    stopped = false
    setWaiting(false)
  }

  function toggle() {
    if (waiting) {
      play()
    } else {
      // Set here too: a clip that has not started sends no pause event.
      stopped = true
      waitForViewer()
      video.pause()
    }
  }

  const observer = new IntersectionObserver(
    entries => {
      inView = entries.at(-1)?.isIntersecting ?? false
      update()
    },
    { threshold: IN_VIEW },
  )
  const cancelStart = whenIdle(() => observer.observe(video))
  video.addEventListener('pause', onPause)
  video.addEventListener('play', onPlay)
  document.addEventListener('visibilitychange', update)
  reducedMotion.addEventListener('change', onMotionChange)
  function stop() {
    cancelStart()
    observer.disconnect()
    video.removeEventListener('pause', onPause)
    video.removeEventListener('play', onPlay)
    document.removeEventListener('visibilitychange', update)
    reducedMotion.removeEventListener('change', onMotionChange)
  }
  return { stop, toggle }
}

/**
 * One of an item's clips: muted, looped, and playing only while it is in view.
 * People who prefer reduced motion get its first frame. With a `label`, a tap
 * pauses it and another plays it, and a play icon shows while it waits for one.
 *
 * Nothing of it downloads until the page has loaded, so clips never compete
 * with the images of the first screen. Until then its box is plain grey, with
 * the size of the clip in the same variables as `MediaImage`.
 */
export function MediaClip({
  boxClassName,
  className,
  clip,
  label,
}: {
  /** The box around the clip. */
  boxClassName?: string
  className?: string
  clip: ItemFile
  /** Names the clip and its control. Without it, what is around it does both. */
  label?: string
}) {
  const video = useRef<HTMLVideoElement>(null)
  const playback = useRef<ReturnType<typeof playInView> | null>(null)
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    if (!video.current) {
      return
    }
    const current = playInView(video.current, setWaiting)
    playback.current = current
    return current.stop
  }, [])
  return (
    <MediaBox className={boxClassName} file={clip}>
      <video
        // Its control, or what is around it, speaks for it.
        aria-hidden
        className={cn('block', className)}
        height={clip.height ?? undefined}
        loop
        muted
        playsInline
        preload='none'
        ref={video}
        src={`${clip.url}#t=${FIRST_FRAME}`}
        width={clip.width ?? undefined}
      />
      {label === undefined ? null : (
        <Button
          aria-label={`${waiting ? 'Play' : 'Pause'} ${label}`}
          className='absolute inset-0 size-full'
          onClick={() => playback.current?.toggle()}
          variant='overlay'
        >
          {waiting ? <PlayGlyph /> : null}
        </Button>
      )}
    </MediaBox>
  )
}
