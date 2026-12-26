import { XIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerVirtualKeyboardProvider,
} from '@/components/ui/drawer'
import { useMediaQuery } from '@/hooks/use-media-query'

/**
 * A modal drawer over the page. On desktop it comes in from the right;
 * on mobile it is a bottom sheet that keeps focused fields above the keyboard.
 *
 * `onClose` runs when the owner asks to close it (close button, Escape,
 * swipe or a tap outside); the parent decides whether it closes.
 */
export function GalleryDrawer({
  children,
  contentKey,
  description,
  onClose,
  open,
  title,
}: {
  children: ReactNode
  /**
   * Names what the drawer shows. When it changes while the drawer is open,
   * the new content starts at the top with focus on the drawer.
   */
  contentKey?: string
  description?: ReactNode
  onClose: () => void
  open: boolean
  title: ReactNode
}) {
  const desktop = useMediaQuery('(min-width: 48rem)', true)
  const popup = useRef<HTMLDivElement>(null)
  const shownKey = useRef(contentKey)
  useEffect(() => {
    if (shownKey.current !== contentKey) {
      shownKey.current = contentKey
      // The control that changed the content went away with the focus.
      popup.current?.focus()
    }
  }, [contentKey])
  return (
    <Drawer
      onOpenChange={next => {
        if (!next) {
          onClose()
        }
      }}
      open={open}
      showSwipeHandle={!desktop}
      swipeDirection={desktop ? 'right' : 'down'}
    >
      <DrawerVirtualKeyboardProvider>
        <DrawerContent ref={popup} variant='floating'>
          <DrawerHeader className='flex-row items-center gap-2 border-b pb-3 md:gap-2'>
            <div className='flex min-w-0 flex-1 flex-col gap-0.5 text-left'>
              <DrawerTitle className='truncate'>{title}</DrawerTitle>
              {description ? (
                <DrawerDescription>{description}</DrawerDescription>
              ) : null}
            </div>
            <DrawerClose
              render={
                <Button aria-label='Close' size='icon-sm' variant='ghost' />
              }
            >
              <XIcon aria-hidden />
            </DrawerClose>
          </DrawerHeader>
          <div
            // Room to scroll the last controls clear of the notices, which show
            // over the drawer.
            className='min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 in-[body:has([data-slot=reload-notices])]:pb-40'
            // Without an id the router restores scroll by DOM position, so new
            // content would get the offset of what it replaced.
            data-scroll-restoration-id={contentKey && `drawer-${contentKey}`}
            key={contentKey}
          >
            {children}
          </div>
        </DrawerContent>
      </DrawerVirtualKeyboardProvider>
    </Drawer>
  )
}
