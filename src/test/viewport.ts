const MIN_WIDTH_REM = /min-width:\s*(?<rem>[\d.]+)rem/u

/** The width tests run at unless they set another: a desktop at Tailwind `xl`. */
export const DESKTOP_WIDTH = 1280

const listeners = new Set<() => void>()
let answer: (query: string) => boolean = () => false

/**
 * Makes `matchMedia`, which jsdom lacks, answer `min-width` queries in `rem`
 * as a viewport `width` px wide, `(pointer: coarse)` as a touch device when
 * `coarse`, and `(prefers-reduced-motion: reduce)` as `reducedMotion` says.
 * Calling it again changes the answers and tells everyone who listens, so do
 * it inside `act` once something is rendered.
 */
export function setViewport(
  width: number,
  { coarse = false, reducedMotion = false } = {},
) {
  answer = query => {
    const rem = MIN_WIDTH_REM.exec(query)?.groups?.rem
    return rem
      ? width >= Number(rem) * 16
      : (coarse && query === '(pointer: coarse)') ||
          (reducedMotion && query === '(prefers-reduced-motion: reduce)')
  }
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      addEventListener: (_type: string, listener: () => void) =>
        listeners.add(listener),
      get matches() {
        return answer(query)
      },
      media: query,
      removeEventListener: (_type: string, listener: () => void) =>
        listeners.delete(listener),
    }),
  })
  for (const listener of listeners) {
    listener()
  }
}
