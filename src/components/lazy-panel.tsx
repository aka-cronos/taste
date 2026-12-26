import type { ComponentType } from 'react'
import { useEffect, useState } from 'react'
import { ReloadNotice } from '@/components/reload-notice'
import { sharedValue } from '@/lib/shared-value'

/** The longest a busy page holds back its panels once it has loaded. */
const IDLE_TIMEOUT = 2000

/**
 * Runs `task` once the page has loaded, images included, and has nothing else
 * to do. Returns a function that calls it off.
 */
function whenIdle(task: () => void) {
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

/**
 * A panel over the page whose code stays out of the first load. It arrives when
 * the page goes idle, or before that on `preload()` or while `needed`. From
 * then on the panel stays mounted, so it opens and closes as if it had always
 * been there. When its code cannot load while `needed`, `failure` says so.
 *
 * The server and hydration render nothing, as closed panels do. The server must
 * not even start the import: its promise would outlive the request (#205).
 */
export function lazyPanel<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
) {
  const initial: { failed: boolean; Panel?: ComponentType<Props> } = {
    failed: false,
  }
  const state = sharedValue(initial)
  let loading: Promise<void> | undefined

  async function loadPanel() {
    try {
      state.set({ failed: false, Panel: await load() })
    } catch {
      // The next call tries again.
      loading = undefined
      state.set({ failed: true })
    }
  }

  /**
   * Joins the load on its way, or starts one. A notice about the last failure
   * stays up meanwhile: nobody asked for this try, so it is still the news.
   */
  function loadQuietly() {
    loading ??= loadPanel()
    return loading
  }

  /**
   * Gets the code now, and takes back what the last try said. Never rejects;
   * does nothing on the server.
   */
  function preload() {
    if (typeof window === 'undefined') {
      return Promise.resolve()
    }
    if (state.get().failed) {
      state.set(initial)
    }
    return loadQuietly()
  }

  // biome-ignore lint/correctness/noComponentHookFactories: called once per panel, at module level
  function LazyPanel(
    props: Props & {
      /** What to say when the code can't load. */
      failure?: string
      /** The panel is open, so its code can't wait for the page to go idle. */
      needed?: boolean
    },
  ) {
    const { failure = 'Could not open this.', needed } = props
    const { failed, Panel } = state.use()
    // A failure from before the panel was needed is not news: that load is
    // about to be tried again.
    const [asked, setAsked] = useState(false)
    useEffect(() => whenIdle(loadQuietly), [])
    useEffect(() => {
      if (needed) {
        preload()
      }
      setAsked(Boolean(needed))
    }, [needed])
    if (Panel) {
      return <Panel {...props} />
    }
    return failed && needed && asked ? <ReloadNotice message={failure} /> : null
  }
  return Object.assign(LazyPanel, { preload })
}
