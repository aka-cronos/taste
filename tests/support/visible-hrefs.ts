import type { Browser } from '@e2e-dev/web'

/**
 * Links of the item cards on screen, in DOM order. The gallery renders one
 * column layout per breakpoint, so the cards of the hidden ones are left out.
 */
export const visibleHrefs = (browser: Browser) =>
  browser.evaluate(() =>
    Array.from(document.querySelectorAll('main article a'))
      .filter(
        anchor => anchor instanceof HTMLElement && anchor.offsetParent !== null,
      )
      .map(anchor => anchor.getAttribute('href')),
  )
