import { useRouter } from '@tanstack/react-router'
import { useCallback, useEffect, useState } from 'react'
import type { PastedItem } from '@/components/gallery/add-item-drawer'
import { lazyPanel } from '@/components/lazy-panel'
import { Button } from '@/components/ui/button'
import { safeHttpUrl } from '@/lib/items/model'

export const LazyAddItemDrawer = lazyPanel(
  async () =>
    (await import('@/components/gallery/add-item-drawer')).AddItemDrawer,
)

/** What a paste outside a text field holds, or null when it adds nothing. */
function pastedItem(event: ClipboardEvent): PastedItem | null {
  if (
    event.target instanceof HTMLElement &&
    event.target.closest('input, textarea, [contenteditable="true"]')
  ) {
    return null
  }
  const [file] = Array.from(event.clipboardData?.files ?? [])
  if (file) {
    return { file, type: 'image' }
  }
  const text = event.clipboardData?.getData('text/plain').trim()
  return text ? { text, type: safeHttpUrl(text) ? 'link' : 'note' } : null
}

/**
 * The owner's "Add item" button and its form, which opens in a drawer.
 * Pasting an image, link or note anywhere on the page opens it pre-filled,
 * even before the form's code has loaded.
 * Pass `open` and `onOpenChange` to control the drawer, e.g. from the URL.
 */
export function AddItem({
  onOpenChange,
  open: controlledOpen,
  tags = [],
}: {
  onOpenChange?: (open: boolean, options?: { ignoreBlocker?: boolean }) => void
  open?: boolean
  tags?: string[]
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  // What the last request to open the form brought. The page may refuse that
  // request, to keep unsaved changes, and never says so: the form only gets
  // this once it is open, and any other way in replaces it.
  const [pasted, setPasted] = useState<PastedItem>()
  const { history } = useRouter()
  const open = controlledOpen ?? uncontrolledOpen
  const setOpen = useCallback(
    (next: boolean, options?: { ignoreBlocker?: boolean }) => {
      setUncontrolledOpen(next)
      if (next !== open) {
        onOpenChange?.(next, options)
      }
    },
    [onOpenChange, open],
  )
  const openWith = useCallback(
    (item?: PastedItem) => {
      setPasted(item)
      setOpen(true)
    },
    [setOpen],
  )
  useEffect(() => {
    function paste(event: ClipboardEvent) {
      const item = pastedItem(event)
      if (item) {
        event.preventDefault()
        openWith(item)
      }
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [openWith])
  // Back and Forward can reach an entry with the form open, but bring nothing.
  useEffect(
    () =>
      history.subscribe(({ action }) => {
        if (action.type !== 'PUSH' && action.type !== 'REPLACE') {
          setPasted(undefined)
        }
      }),
    [history],
  )
  // Leaving before the form has loaded, as with Back, cancels the paste too.
  useEffect(() => {
    if (!open) {
      setPasted(undefined)
    }
  }, [open])
  return (
    <section
      aria-label='Add to gallery'
      className='mb-6 flex flex-wrap items-center gap-3'
    >
      <Button
        aria-expanded={open}
        onClick={() => openWith()}
        onFocus={LazyAddItemDrawer.preload}
        onPointerEnter={LazyAddItemDrawer.preload}
        type='button'
      >
        Add item
      </Button>
      <p className='text-muted-foreground text-sm'>
        Paste an image, link or note to get started.
      </p>
      <LazyAddItemDrawer
        needed={open}
        onOpenChange={setOpen}
        open={open}
        pasted={open ? pasted : undefined}
        tags={tags}
      />
    </section>
  )
}
