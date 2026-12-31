import { useMutation } from '@tanstack/react-query'
import type { ComponentProps, ReactElement, ReactNode } from 'react'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { AlertDialogTrigger } from '@/components/ui/alert-dialog'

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
  return (
    <ConfirmDialog
      confirmLabel={confirm.isPending ? busyLabel : confirmLabel}
      description={description}
      disabled={confirm.isPending}
      error={confirm.isError ? error : undefined}
      onConfirm={() => confirm.mutate()}
      onOpenChange={next => {
        if (!confirm.isPending) {
          confirm.reset()
          setOpen(next)
        }
      }}
      open={open}
      title={title}
      trigger={
        <AlertDialogTrigger render={trigger}>{confirmLabel}</AlertDialogTrigger>
      }
    />
  )
}
