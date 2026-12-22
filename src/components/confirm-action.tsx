import { useMutation } from '@tanstack/react-query'
import type { ComponentProps, ReactElement, ReactNode } from 'react'
import { useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'

/**
 * A button that asks before a destructive action. The dialog stays open while
 * the action runs, closes once it succeeds, and shows `error` if it fails.
 */
export function ConfirmAction({
  action,
  busyLabel,
  confirmLabel,
  description,
  error,
  title,
  trigger,
}: {
  action: () => Promise<void>
  /** The confirm button's label while the action runs. */
  busyLabel: string
  /** Labels both the button that opens the dialog and the one that confirms. */
  confirmLabel: string
  description: ReactNode
  error: string
  title: ReactNode
  /** The button that opens the dialog, without its label. */
  trigger: ReactElement<ComponentProps<'button'>>
}) {
  const [open, setOpen] = useState(false)
  const confirm = useMutation({
    mutationFn: action,
    onSuccess: () => setOpen(false),
  })
  const label = confirm.isPending ? busyLabel : confirmLabel
  return (
    <AlertDialog
      onOpenChange={next => {
        if (!confirm.isPending) {
          confirm.reset()
          setOpen(next)
        }
      }}
      open={open}
    >
      <AlertDialogTrigger render={trigger}>{confirmLabel}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className='wrap-anywhere'>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {confirm.isError ? <p role='alert'>{error}</p> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={confirm.isPending}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={confirm.isPending}
            onClick={() => confirm.mutate()}
            variant='destructive'
          >
            {label}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
