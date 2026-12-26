import { LazyToaster } from '@/components/lazy-toaster'

/**
 * Copies text and says with a toast whether it worked. `what` names it
 * mid-sentence, such as `link`.
 */
export async function copyText(text: string, what: string) {
  let copied = true
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    copied = false
  }
  // Don't wait for the page to go idle. Sonner keeps a toast that comes before
  // its toaster and shows it once that mounts.
  LazyToaster.preload()
  const { toast } = await import('sonner')
  if (copied) {
    toast.success(`${what.charAt(0).toUpperCase()}${what.slice(1)} copied.`)
  } else {
    toast.error(`Could not copy the ${what}.`)
  }
}
