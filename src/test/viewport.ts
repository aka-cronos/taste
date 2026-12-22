const MIN_WIDTH_REM = /min-width:\s*(?<rem>[\d.]+)rem/u

/** The width tests run at unless they set another: a desktop at Tailwind `xl`. */
export const DESKTOP_WIDTH = 1280

/**
 * Makes `matchMedia`, which jsdom lacks, answer `min-width` queries in `rem`
 * as a viewport `width` px wide, and `(pointer: coarse)` as a touch device
 * when `coarse`. Listeners are never called.
 */
export function setViewport(width: number, { coarse = false } = {}) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => {
      const rem = MIN_WIDTH_REM.exec(query)?.groups?.rem
      return {
        addEventListener: () => undefined,
        matches: rem
          ? width >= Number(rem) * 16
          : coarse && query === '(pointer: coarse)',
        media: query,
        removeEventListener: () => undefined,
      }
    },
  })
}
