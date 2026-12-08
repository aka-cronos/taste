import { useCallback, useSyncExternalStore } from 'react'

function canMatch() {
  return (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  )
}

/**
 * Whether `query` matches the viewport. Returns `fallback` on the server,
 * while hydrating, and where `matchMedia` is unavailable. A `null` fallback
 * tells those cases apart from a known answer.
 */
export function useMediaQuery(query: string, fallback?: boolean): boolean
export function useMediaQuery(query: string, fallback: null): boolean | null
export function useMediaQuery(query: string, fallback: boolean | null = false) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!canMatch()) {
        return () => undefined
      }
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(
    subscribe,
    () => (canMatch() ? window.matchMedia(query).matches : fallback),
    () => fallback,
  )
}
