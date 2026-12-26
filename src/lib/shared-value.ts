import { useSyncExternalStore } from 'react'

/** A value that lives outside React and re-renders what reads it with `use`. */
export function sharedValue<T>(initial: T) {
  let value = initial
  const listeners = new Set<() => void>()
  const get = () => value
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  return {
    get,
    set: (next: T) => {
      value = next
      for (const listener of listeners) {
        listener()
      }
    },
    /** The value in a component. The server and hydration see `initial`. */
    use: () => useSyncExternalStore(subscribe, get, () => initial),
  }
}
