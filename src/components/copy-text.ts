import { showToast } from '@/components/lazy-toaster'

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
  await (copied
    ? showToast(
        'success',
        `${what.charAt(0).toUpperCase()}${what.slice(1)} copied.`,
      )
    : showToast('error', `Could not copy the ${what}.`))
}
