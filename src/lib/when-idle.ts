/** The longest a busy page holds back a task once it has loaded. */
const IDLE_TIMEOUT = 2000

/**
 * Runs `task` once the page has loaded, images included, and has nothing else
 * to do. Returns a function that calls it off.
 */
export function whenIdle(task: () => void) {
  let cancelIdle: () => void = () => undefined
  function wait() {
    // Safari only has it in recent versions.
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(task, { timeout: IDLE_TIMEOUT })
      cancelIdle = () => window.cancelIdleCallback(id)
    } else {
      const id = window.setTimeout(task, 200)
      cancelIdle = () => window.clearTimeout(id)
    }
  }
  if (document.readyState === 'complete') {
    wait()
  } else {
    window.addEventListener('load', wait, { once: true })
  }
  return () => {
    window.removeEventListener('load', wait)
    cancelIdle()
  }
}
