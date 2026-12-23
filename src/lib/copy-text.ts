import { toast } from 'sonner'

/**
 * Copies text and says with a toast whether it worked. `what` names it
 * mid-sentence, such as `link`.
 */
export async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what.charAt(0).toUpperCase()}${what.slice(1)} copied.`)
  } catch {
    toast.error(`Could not copy the ${what}.`)
  }
}
