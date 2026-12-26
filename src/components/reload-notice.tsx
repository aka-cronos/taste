import { useLayoutEffect } from 'react'
import { Button } from '@/components/ui/button'
import { sharedValue } from '@/lib/shared-value'

/** Reloading also gets past code that a new deploy has replaced. */
export function ReloadButton() {
  return (
    <Button
      onClick={() => window.location.reload()}
      size='sm'
      variant='outline'
    >
      Reload
    </Button>
  )
}

const notices = sharedValue<{ message: string }[]>([])

/**
 * Says over the page that some of its code could not load. `ReloadNotices`
 * shows it, so several at once don't cover each other.
 */
export function ReloadNotice({ message }: { message: string }) {
  useLayoutEffect(() => {
    const notice = { message }
    notices.set([...notices.get(), notice])
    return () => notices.set(notices.get().filter(other => other !== notice))
  }, [message])
  return null
}

/**
 * Where the notices show, over any drawer or dialog, whichever opened first.
 * Render it once, on every page. An open drawer hides what was on the page
 * before it from screen readers, and closes when that is pressed. So this adds
 * nothing until there is a notice, and `aria-live` keeps an earlier one from
 * being hidden.
 */
export function ReloadNotices() {
  // Two panels that fail alike have one thing to say.
  const messages = new Set(notices.use().map(({ message }) => message))
  return messages.size > 0 ? (
    <div
      className='pointer-events-none fixed inset-x-4 bottom-4 z-60 flex flex-col items-center gap-2'
      data-slot='reload-notices'
    >
      {[...messages].map(message => (
        <div
          aria-live='assertive'
          className='bg-popover text-popover-foreground pointer-events-auto flex w-fit items-center gap-3 rounded-lg border p-3 text-sm shadow-lg'
          key={message}
          role='alert'
        >
          <p>{message}</p>
          <ReloadButton />
        </div>
      ))}
    </div>
  ) : null
}
