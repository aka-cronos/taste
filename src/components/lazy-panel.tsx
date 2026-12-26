import type { ComponentType } from 'react'
import { useEffect, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'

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

function LoadFailed() {
  return (
    <div
      className='bg-popover text-popover-foreground fixed inset-x-4 bottom-4 z-50 mx-auto flex w-fit items-center gap-3 rounded-lg border p-3 text-sm shadow-lg'
      role='alert'
    >
      Could not open this.
      {/* A reload also gets past code that a new deploy has replaced. */}
      <Button
        onClick={() => window.location.reload()}
        size='sm'
        variant='outline'
      >
        Reload
      </Button>
    </div>
  )
}

/**
 * A panel over the page whose code stays out of the first load. It arrives when
 * the page goes idle, or before that on `preload()` or while `needed`. From
 * then on the panel stays mounted, so it opens and closes as if it had always
 * been there.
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
    useEffect(() => whenIdle(preload), [])
    useEffect(() => {
      if (needed) {
        preload()
      }
    }, [needed])
    if (Panel) {
      return <Panel {...props} />
    }
    return failed && needed ? <LoadFailed /> : null
  }
  return Object.assign(LazyPanel, { preload })
}
