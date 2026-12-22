import type { Browser } from '@e2e-dev/web'
import { expect } from 'e2e'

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
