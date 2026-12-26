import type { ComponentType } from 'react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { ReloadNotice } from '@/components/reload-notice'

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
  failure = 'Could not open this.',
) {
  const initial: { failed: boolean; Panel?: ComponentType<Props> } = {
    failed: false,
  }
  let state = initial
  let loading: Promise<void> | undefined
  const listeners = new Set<() => void>()

  function setState(next: typeof state) {
    state = next
    for (const listener of listeners) {
      listener()
    }
  }

  async function loadPanel() {
    if (state.failed) {
      setState(initial)
    }
    try {
      setState({ failed: false, Panel: await load() })
    } catch {
      setState({ failed: true })
      // The next call tries again.
      loading = undefined
    }
  }

  /** Gets the code now. Never rejects; does nothing on the server. */
  function preload() {
    if (typeof window === 'undefined') {
      return Promise.resolve()
    }
    loading ??= loadPanel()
    return loading
  }

  function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  // biome-ignore lint/correctness/noComponentHookFactories: called once per panel, at module level
  function LazyPanel(
    props: Props & {
      /** The panel is open, so its code can't wait for the page to go idle. */
      needed?: boolean
    },
  ) {
    const { needed } = props
    const { failed, Panel } = useSyncExternalStore(
      subscribe,
      () => state,
      () => initial,
    )
    // A failure from before the panel was needed is not news: that load is
    // about to be tried again.
    const [asked, setAsked] = useState(false)
    useEffect(() => whenIdle(preload), [])
    useEffect(() => {
      if (needed) {
        preload()
      }
      setAsked(Boolean(needed))
    }, [needed])
    if (Panel) {
      return <Panel {...props} />
    }
    return failed && needed && asked ? (
      <ReloadNotice>{failure}</ReloadNotice>
    ) : null
  }
  return Object.assign(LazyPanel, { preload })
}
