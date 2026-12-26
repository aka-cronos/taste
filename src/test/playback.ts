import { act } from '@testing-library/react'
import { onTestFinished, vi } from 'vitest'

/**
 * Gives jsdom what it lacks to play clips, until the test ends: a `<video>`
 * that plays and pauses, and an `IntersectionObserver` the test drives. Clips
 * are out of view until `show` brings them in.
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
  const media = window.HTMLMediaElement.prototype
  const spies = [
    vi.spyOn(media, 'paused', 'get').mockImplementation(function paused(
      this: HTMLMediaElement,
    ) {
      return !playing.has(this)
    }),
    vi.spyOn(media, 'play').mockImplementation(function play(
      this: HTMLMediaElement,
    ) {
      playing.add(this)
      this.dispatchEvent(new Event('play'))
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
    /** Brings a clip into view, or takes it out. */
    show: (clip: Element, visible = true) =>
      act(() => observed.get(clip)?.(visible)),
  }
}
