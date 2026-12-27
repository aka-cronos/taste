import { cn } from 'cn'
import { useEffect, useRef, useState } from 'react'
import { PlayGlyph } from '@/components/gallery/media-marks'
import { MediaBox } from '@/components/media-image'
import { Button } from '@/components/ui/button'
import type { ItemFile } from '@/lib/items/model'
import { whenIdle } from '@/lib/when-idle'

/** How much of a clip must show for it to play. */
const IN_VIEW = 0.1

/** In seconds. Safari shows no frame of a paused clip still at its start. */
const FIRST_FRAME = 0.001

/** In milliseconds, the least between two starts of a clip the browser pauses. */
const RESUME_EVERY = 3000

/**
 * Plays `video` while it is in view and pauses it when it leaves, once the page
 * has loaded. With reduced motion, or where the browser won't let it play, it
 * only shows its first frame; turning reduced motion on takes it back there.
 *
 * Safari may stop drawing a clip told to play during a seek, though it says it
 * plays. So only a clip that waits seeks to its first frame, and none is told to
 * play while it seeks.
 *
 * A clip the browser pauses plays again at once, or a few seconds after its last
 * start if the browser keeps pausing it.
 *
 * `onWaiting` tells whether the clip is waiting to be played: it can't play on
 * its own, or the viewer paused it. One that is about to play, or out of view,
 * is not. `toggle` does what the viewer asks for: it plays a clip that waits,
 * also with reduced motion, and any other stays paused until the next `toggle`.
 * `stop` ends all this.
 */
function playInView(
  video: HTMLVideoElement,
  onWaiting: (waiting: boolean) => void,
) {
  // Followed here and not in React: a change must not forget who paused it.
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let inView = false
  let waiting = false
  /** What the viewer last asked for. To play lasts until it leaves the view. */
  let asked: 'pause' | 'play' | null = null
  let startedAt = 0
  let resumeTimer = 0

  function setWaiting(next: boolean) {
    waiting = next
    onWaiting(next)
  }

  function shouldPlay() {
    return (
      inView &&
      !document.hidden &&
      asked !== 'pause' &&
      (asked === 'play' || !reducedMotion.matches)
    )
  }

  function showFirstFrame() {
    // Without metadata it would be a start time, and so a seek while it loads.
    if (
      waiting &&
      video.paused &&
      video.currentTime === 0 &&
      video.readyState >= HTMLMediaElement.HAVE_METADATA
    ) {
      video.currentTime = FIRST_FRAME
    }
  }

  function waitForViewer() {
    // Enough to show its first frame.
    video.preload = 'metadata'
    setWaiting(true)
    showFirstFrame()
  }

  async function play() {
    startedAt = performance.now()
    if (video.seeking) {
      // Loading again ends the seek. Waiting for its end would lose the viewer's
      // tap, without which the browser may refuse to play.
      video.load()
    }
    try {
      await video.play()
    } catch (error) {
      // Phones refuse in low power mode. Leaving mid-load aborts it too, but
      // then there is nothing to show. A refusal may also come late, once a
      // newer start, such as the viewer's tap, already plays.
      if (
        video.paused &&
        error instanceof DOMException &&
        error.name === 'NotAllowedError'
      ) {
        waitForViewer()
      }
    }
  }

  /** Brings the clip to what it should be doing. */
  function update() {
    if (!inView) {
      video.pause()
    } else if (video.paused && !document.hidden) {
      if (shouldPlay()) {
        play()
      } else {
        waitForViewer()
      }
    }
  }

  function onMotionChange() {
    if (reducedMotion.matches && asked !== 'pause') {
      asked = null
      video.pause()
      if (video.currentTime > FIRST_FRAME) {
        video.currentTime = FIRST_FRAME
      }
    }
    update()
  }

  function onPause() {
    // Only the browser pauses a clip that should play. The event comes late: the
    // clip may play again by now.
    if (!(video.paused && shouldPlay())) {
      return
    }
    const wait = startedAt + RESUME_EVERY - performance.now()
    if (wait <= 0) {
      play()
    } else {
      waitForViewer()
      window.clearTimeout(resumeTimer)
      resumeTimer = window.setTimeout(update, wait)
    }
  }

  function onPlay() {
    // It comes late too: the viewer may have paused the clip meanwhile.
    if (!video.paused) {
      setWaiting(false)
    }
  }

  function toggle() {
    if (waiting) {
      asked = 'play'
      play()
    } else {
      asked = 'pause'
      video.pause()
      waitForViewer()
    }
  }

  const observer = new IntersectionObserver(
    entries => {
      inView = entries.at(-1)?.isIntersecting ?? false
      if (!inView && asked === 'play') {
        asked = null
      }
      update()
    },
    { threshold: IN_VIEW },
  )
  const cancelStart = whenIdle(() => observer.observe(video))
  video.addEventListener('loadedmetadata', showFirstFrame)
  video.addEventListener('pause', onPause)
  video.addEventListener('play', onPlay)
  document.addEventListener('visibilitychange', update)
  reducedMotion.addEventListener('change', onMotionChange)
  function stop() {
    cancelStart()
    observer.disconnect()
    window.clearTimeout(resumeTimer)
    video.removeEventListener('loadedmetadata', showFirstFrame)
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
        src={clip.url}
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
