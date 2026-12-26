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
  dropLeftovers(toast)
  return ui.Toaster
})

/**
 * The latest message, which needs the toaster. If that can't load, its notice
 * says the message instead.
 */
const latest = sharedValue<{ message: string } | null>(null)
/** Counts sign-ins and sign-outs: a message belongs to who caused it. */
let session = 0

/** Whether sonner may still hold toasts of an owner who signed out. */
let leftovers = false

function dropLeftovers(from: typeof sonnerToast) {
  if (leftovers) {
    leftovers = false
    from.dismiss()
  }
}

/** Drops what the last session had to say, seen or not. */
async function changeSession(ownerLeft: boolean) {
  session += 1
  latest.set(null)
  if (!ownerLeft) {
    return
  }
  leftovers = true
  try {
    // Sonner also keeps the toasts of code that calls it directly. If the
    // toaster loads during this import, it drops them before it shows any.
    dropLeftovers(toast ?? (await import('sonner')).toast)
  } catch {
    // Without its code, nothing waits in it.
    leftovers = false
  }
}

/**
 * Shows the toasts. Any that come before its code wait for it. While the owner
 * is `signedIn`, toasts report what an action did: without the toaster nobody
 * would learn it, so a page that can't load it says so. A change of `signedIn`
 * is a sign-in or a sign-out, and drops the messages from before it.
 */
export function LazyToaster({ signedIn = false }: { signedIn?: boolean }) {
  const current = latest.use()
  useEffect(
    () => () => {
      changeSession(signedIn)
    },
    [signedIn],
  )
  return (
    <Toaster
      failure={current ? `${current.message} ${LOAD_FAILURE}` : LOAD_FAILURE}
      // A new one can't show a toast that the last one was about to, and tries
      // a failed load again.
      key={String(signedIn)}
      needed={signedIn || current !== null}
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
