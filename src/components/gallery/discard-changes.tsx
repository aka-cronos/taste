import type { ParsedLocation } from '@tanstack/react-router'
import { useRouter } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useState } from 'react'
import { panelIdentity } from '@/components/gallery/item-panel'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

/**
 * While `enabled`, holds navigations that would close or switch the open
 * drawer (or leave the page) when `isDirty()` returns true, until the owner
 * discards or keeps their changes. Reloading or closing the tab asks the
 * browser to confirm instead. Pending mutations block navigation outright,
 * including filter changes that could remount the form.
 *
 * `identify` tells where a location puts the form: a navigation that keeps it
 * the same is let through. By default, the page and its Item panel.
 *
 * Read dirty state from the form at call time, e.g.
 * `() => form.state.isDirty`.
 */
export function useDiscardGuard({
  enabled = true,
  identify = panelIdentity,
  isDirty,
  isBusy = () => false,
}: {
  enabled?: boolean
  /** Must keep its identity between renders. */
  identify?: (location: ParsedLocation) => string
  isDirty: () => boolean
  isBusy?: () => boolean
}) {
  const router = useRouter()
  const [pending, setPending] = useState<{
    resolve: (leave: boolean) => void
  } | null>(null)
  const dirty = useEffectEvent(isDirty)
  const busy = useEffectEvent(isBusy)
  useEffect(() => {
    if (!enabled) {
      return
    }
    return router.history.block({
      blockerFn: async ({ currentLocation, nextLocation }) => {
        if (busy()) {
          return true
        }
        if (
          !dirty() ||
          identify(router.parseLocation(currentLocation)) ===
            identify(router.parseLocation(nextLocation))
        ) {
          return false
        }
        const leave = await new Promise<boolean>(resolve => {
          setPending({ resolve })
        })
        setPending(null)
        return !leave
      },
      enableBeforeUnload: () => busy() || dirty(),
    })
  }, [enabled, identify, router])
  return {
    /** A navigation is waiting for the owner to decide. */
    blocked: Boolean(pending),
    /** Lets the waiting navigation through (`true`) or cancels it. */
    resolve: (leave: boolean) => pending?.resolve(leave && !isBusy()),
  }
}

/** Asks before throwing away unsaved form changes. */
export function DiscardChangesDialog({
  onDiscard,
  onKeepEditing,
  open,
}: {
  onDiscard: () => void
  onKeepEditing: () => void
  open: boolean
}) {
  return (
    <AlertDialog
      onOpenChange={next => {
        if (!next) {
          onKeepEditing()
        }
      }}
      open={open}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Discard changes?</AlertDialogTitle>
          <AlertDialogDescription>
            Your unsaved changes will be lost.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <AlertDialogAction onClick={onDiscard} variant='destructive'>
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
