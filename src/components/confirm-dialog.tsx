import type { ReactElement, ReactNode } from 'react'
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
 * What every confirmation looks like, and nothing else: whoever renders it runs
 * the action, and decides when it opens, closes and forgets an error.
 */
export function ConfirmDialog({
  cancelLabel = 'Cancel',
  confirmLabel,
  description,
  disabled,
  error,
  onConfirm,
  onOpenChange,
  open,
  title,
  trigger,
}: {
  cancelLabel?: string
  confirmLabel: string
  description: ReactNode
  /** Holds both buttons, while the action runs. */
  disabled?: boolean
  error?: string
  onConfirm: () => void
  onOpenChange: (open: boolean) => void
  open: boolean
  title: ReactNode
  /** An `AlertDialogTrigger`, when the dialog has its own button. */
  trigger?: ReactElement
}) {
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      {trigger}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className='wrap-anywhere'>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {error ? <p role='alert'>{error}</p> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={disabled}>
            {cancelLabel}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={disabled}
            onClick={onConfirm}
            variant='destructive'
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
