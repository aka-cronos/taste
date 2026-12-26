import { useEffect } from 'react'
import type { toast as sonnerToast } from 'sonner'
import { lazyPanel } from '@/components/lazy-panel'
import { sharedValue } from '@/lib/shared-value'

const LOAD_FAILURE = 'Part of this page could not load.'

/** How long a notice repeats a message. Longer than a toast: it has a button. */
const MESSAGE_TIME = 10_000

/** Sonner's own `toast`, once the toaster has loaded. */
let toast: typeof sonnerToast | undefined

const Toaster = lazyPanel(async () => {
  const [ui, sonner] = await Promise.all([
    import('@/components/ui/sonner'),
    import('sonner'),
  ])
  ;({ toast } = sonner)
  return ui.Toaster
})

/**
 * The latest message, which needs the toaster. If that can't load, its notice
 * says the message instead.
 */
const latest = sharedValue<{ message: string } | null>(null)
/** Counts sign-ins and sign-outs: a message belongs to who caused it. */
let session = 0

/** Drops every message still waiting for the toaster. */
async function endSession() {
  session += 1
  latest.set(null)
  if (toast) {
    return
  }
  try {
    // Sonner also keeps the toasts of code that calls it directly.
    const sonner = await import('sonner')
    if (!toast) {
      sonner.toast.dismiss()
    }
  } catch {
    // Without its code, nothing waits in it.
  }
}

/**
 * Shows the toasts. Any that come before its code wait for it. Pass `needed`
 * where toasts report what an action did: without the toaster nobody would
 * learn it, so a page that can't load it says so.
 */
export function LazyToaster({ needed = false }: { needed?: boolean }) {
  const current = latest.use()
  useEffect(() => {
    // A message may have needed it already, and then the panel sees no change.
    if (needed) {
      Toaster.preload()
    }
    return () => {
      endSession()
    }
  }, [needed])
  return (
    <Toaster
      failure={current ? `${current.message} ${LOAD_FAILURE}` : LOAD_FAILURE}
      needed={needed || current !== null}
    />
  )
}

/**
 * Shows a toast from code that may run before the toaster has loaded, or when
 * it can't load: then a notice says the message for a while.
 */
export async function showToast(type: 'error' | 'success', message: string) {
  const mine = { message }
  const startedIn = session
  latest.set(mine)
  // Don't wait for the page to go idle.
  await Toaster.preload()
  if (session !== startedIn) {
    return
  }
  if (toast) {
    // Sonner keeps a toast that comes before its toaster mounts.
    toast[type](message)
    return
  }
  setTimeout(() => {
    if (latest.get() === mine) {
      latest.set(null)
    }
  }, MESSAGE_TIME)
}
