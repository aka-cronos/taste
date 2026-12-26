import { useSyncExternalStore } from 'react'
import { lazyPanel } from '@/components/lazy-panel'
import { ReloadNotice } from '@/components/reload-notice'

const LOAD_FAILURE = 'Part of this page could not load.'

const Toaster = lazyPanel(
  async () => (await import('@/components/ui/sonner')).Toaster,
  LOAD_FAILURE,
)

/** What a toast would have said, had its code loaded. */
let unshown: string | null = null
const listeners = new Set<() => void>()

function setUnshown(message: string | null) {
  unshown = message
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Shows the toasts. Any that come before its code wait for it. Pass `needed`
 * where toasts report what an action did: without the toaster nobody would
 * learn it, so a page that can't load it says so.
 */
export function LazyToaster({ needed = false }: { needed?: boolean }) {
  const message = useSyncExternalStore(
    subscribe,
    () => unshown,
    () => null,
  )
  return (
    <>
      <Toaster needed={needed && message === null} />
      {message === null ? null : (
        <ReloadNotice>
          {message} {LOAD_FAILURE}
        </ReloadNotice>
      )}
    </>
  )
}

/**
 * Shows a toast from code that may run before the toaster has loaded, or when
 * it can't load: then the message shows without it.
 */
export async function showToast(type: 'error' | 'success', message: string) {
  try {
    const [{ toast }] = await Promise.all([
      import('sonner'),
      import('@/components/ui/sonner'),
    ])
    // Don't wait for the page to go idle. Sonner keeps a toast that comes
    // before its toaster and shows it once that mounts.
    Toaster.preload()
    setUnshown(null)
    toast[type](message)
  } catch {
    setUnshown(message)
  }
}
