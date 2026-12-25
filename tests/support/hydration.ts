import type { Browser } from '@e2e-dev/web'
import type { Screen } from 'e2e'
import { expect } from 'e2e'

// Hydration waits for the client modules, which a cold dev server compiles on
// request: give it as long as an action gets, not as long as an assertion.
const HYDRATION_TIMEOUT = 30_000

/** Route pattern of the script that hydrates every page. */
export const clientEntry = '**/@id/virtual:tanstack-start-dev-client-entry'

/** Keeps a routed request waiting on `pending` until `release` is called. */
export const holdResponse = () => {
  let release: () => void = () => undefined
  const pending = new Promise<void>(resolve => {
    release = resolve
  })
  return { pending, release }
}

/**
 * Keeps every response that matches `pattern` waiting until the returned
 * function is called, which also removes the route.
 */
export async function holdResponses(
  browser: Browser,
  pattern: RegExp | string,
) {
  const { pending, release } = holdResponse()
  await browser.route(pattern, async route => {
    await pending
    await route.continue()
  })
  return async () => {
    release()
    await browser.unroute(pattern)
  }
}

/**
 * Waits until React has hydrated the first node that matches `selector`.
 * Server-rendered controls are visible before React attaches their handlers,
 * so waiting on a role or an idle network is not enough: an early tap is
 * dropped. Polling for the `__reactProps$` key React sets on hydrated nodes
 * closes that gap.
 */
export async function waitForHydration(browser: Browser, selector: string) {
  await expect
    .poll(
      () =>
        browser.evaluate(sel => {
          const node = document.querySelector(sel)
          return (
            node !== null &&
            Object.keys(node).some(key => key.startsWith('__reactProps$'))
          )
        }, selector),
      { timeout: HYDRATION_TIMEOUT },
    )
    .toBe(true)
}

/**
 * Waits until the item edit form is hydrated: text filled before that shows
 * in the field but never reaches the form's state. `Save changes` stays
 * disabled until then.
 */
export const waitForEditForm = async (screen: Screen) => {
  await expect(screen.getByRole('button', 'Save changes')).toBeEnabled({
    timeout: HYDRATION_TIMEOUT,
  })
}
