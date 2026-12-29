import { vi } from 'vitest'

/**
 * Lets everything the page has loaded so far get older than 30 seconds. The
 * caller goes back to real timers.
 */
export function growStale() {
  vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ['Date'] })
}
