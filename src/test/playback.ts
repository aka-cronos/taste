import { act } from '@testing-library/react'
import { onTestFinished, vi } from 'vitest'

/** `HTMLMediaElement.HAVE_ENOUGH_DATA`. */
const LOADED = 4

/**
 * Gives jsdom what it lacks to play clips, until the test ends: a `<video>`
 * that plays, pauses and seeks, and an `IntersectionObserver` the test drives.
 * Clips are out of view until `show` brings them in, and have no data until
 * `load` gives it to them.
 *
 * Like Safari, a clip told to play while it seeks, or with a start time in its
 * URL, says it plays but is `frozen` until it loads again.
 */
export function stubPlayback() {
  const observed = new Map<Element, (visible: boolean) => void>()
  class FakeIntersectionObserver {
    readonly #callback: IntersectionObserverCallback
    readonly #targets = new Set<Element>()

    constructor(callback: IntersectionObserverCallback) {
      this.#callback = callback
    }

    disconnect() {
      for (const target of this.#targets) {
        observed.delete(target)
      }
    }

    observe(target: Element) {
      this.#targets.add(target)
      observed.set(target, isIntersecting => {
        const entry = { isIntersecting, target }
        Reflect.apply(this.#callback, undefined, [[entry], this])
      })
    }
  }
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
  // Idle at once, so clips need no real wait.
  vi.stubGlobal('requestIdleCallback', (task: () => void) => {
    task()
    return 0
  })
  vi.stubGlobal('cancelIdleCallback', () => undefined)

  const playing = new WeakSet<HTMLMediaElement>()
  const loaded = new WeakSet<HTMLMediaElement>()
  const seeking = new WeakSet<HTMLMediaElement>()
  const frozen = new WeakSet<HTMLMediaElement>()
  const times = new WeakMap<HTMLMediaElement, number>()
  const media = window.HTMLMediaElement.prototype
  const spies = [
    vi.spyOn(media, 'paused', 'get').mockImplementation(function paused(
      this: HTMLMediaElement,
    ) {
      return !playing.has(this)
    }),
    vi.spyOn(media, 'readyState', 'get').mockImplementation(function ready(
      this: HTMLMediaElement,
    ) {
      return loaded.has(this) ? LOADED : 0
    }),
    vi.spyOn(media, 'seeking', 'get').mockImplementation(function isSeeking(
      this: HTMLMediaElement,
    ) {
      return seeking.has(this)
    }),
    vi.spyOn(media, 'currentTime', 'get').mockImplementation(function time(
      this: HTMLMediaElement,
    ) {
      return times.get(this) ?? 0
    }),
    vi.spyOn(media, 'currentTime', 'set').mockImplementation(function seek(
      this: HTMLMediaElement,
      time: number,
    ) {
      times.set(this, time)
      seeking.add(this)
    }),
    // Starts the clip over, without a pause event.
    vi.spyOn(media, 'load').mockImplementation(function reload(
      this: HTMLMediaElement,
    ) {
      for (const state of [playing, loaded, seeking, frozen]) {
        state.delete(this)
      }
      times.delete(this)
    }),
    vi.spyOn(media, 'play').mockImplementation(function play(
      this: HTMLMediaElement,
    ) {
      if (seeking.has(this) || this.src.includes('#')) {
        frozen.add(this)
      }
      if (!playing.has(this)) {
        playing.add(this)
        this.dispatchEvent(new Event('play'))
      }
      return Promise.resolve()
    }),
    vi.spyOn(media, 'pause').mockImplementation(function pause(
      this: HTMLMediaElement,
    ) {
      if (playing.delete(this)) {
        this.dispatchEvent(new Event('pause'))
      }
    }),
  ]
  onTestFinished(() => {
    vi.unstubAllGlobals()
    for (const spy of spies) {
      spy.mockRestore()
    }
  })
  return {
    /** Whether a clip draws nothing, though it may say it plays. */
    isFrozen: (clip: HTMLVideoElement) => frozen.has(clip),
    /** Gives a clip its data. */
    load: (clip: HTMLVideoElement) =>
      act(() => {
        loaded.add(clip)
        clip.dispatchEvent(new Event('loadedmetadata'))
      }),
    /** Ends a clip's seek. */
    seeked: (clip: HTMLVideoElement) => seeking.delete(clip),
    /** Brings a clip into view, or takes it out. */
    show: (clip: Element, visible = true) =>
      act(() => observed.get(clip)?.(visible)),
  }
}
