import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'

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

/** Says over the page that some of its code could not load. */
export function ReloadNotice({ children }: { children: ReactNode }) {
  return (
    <div
      className='bg-popover text-popover-foreground fixed inset-x-4 bottom-4 z-50 mx-auto flex w-fit items-center gap-3 rounded-lg border p-3 text-sm shadow-lg'
      role='alert'
    >
      {children}
      <ReloadButton />
    </div>
  )
}
