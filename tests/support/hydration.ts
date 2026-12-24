import type { Browser } from '@e2e-dev/web'
import { expect } from 'e2e'

/** Keeps a routed request waiting on `pending` until `release` is called. */
export const holdResponse = () => {
  let release: () => void = () => undefined
  const pending = new Promise<void>(resolve => {
    release = resolve
  })
  return { pending, release }
}

/**
 * Waits until React has hydrated the first node that matches `selector`.
 * Server-rendered controls are visible before React attaches their handlers,
 * so waiting on a role is not enough: an early tap is dropped. Polling for the
 * `__reactProps$` key React sets on hydrated nodes closes that gap.
 */
export async function waitForHydration(browser: Browser, selector: string) {
  await expect
    .poll(() =>
      browser.evaluate(sel => {
        const node = document.querySelector(sel)
        return (
          node !== null &&
          Object.keys(node).some(key => key.startsWith('__reactProps$'))
        )
      }, selector),
    )
    .toBe(true)
}
