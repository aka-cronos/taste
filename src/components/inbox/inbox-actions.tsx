import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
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
import {
  deleteInbox,
  discardInbox,
  publishInbox,
} from '@/lib/items/inbox-server'

export type InboxRemoval = 'discard' | 'delete'
export type InboxAction = 'publish' | InboxRemoval

const handlers = {
  delete: deleteInbox,
  discard: discardInbox,
  publish: publishInbox,
}

const DONE: Record<InboxAction, (items: string) => string> = {
  delete: items => `Deleted ${items}.`,
  discard: items => `Discarded ${items}.`,
  publish: items => `Published ${items} to your gallery.`,
}

const FAILED: Record<InboxAction, string> = {
  delete: 'Could not delete. Please try again.',
  discard: 'Could not discard. Please try again.',
  publish: 'Could not publish. Please try again.',
}

export function plural(count: number) {
  return count === 1 ? '1 item' : `${count} items`
}

/**
 * Publishes, discards or deletes inbox items, and reports how many the server
 * changed. One action runs at a time per `mutationKey`. `onDone` runs before
 * the app's data is refreshed, so it can leave an item that is now gone.
 */
export function useInboxAction({
  mutationKey,
  onDone,
}: {
  mutationKey: readonly unknown[]
  onDone: (action: InboxAction, ids: string[]) => unknown
}) {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationKey,
    mutationFn: async ({
      action,
      ids,
    }: {
      action: InboxAction
      ids: string[]
    }) => {
      const changedCount = await handlers[action]({ data: { ids } })
      toast.success(DONE[action](plural(changedCount)))
      await onDone(action, ids)
    },
  })
  return {
    busy: mutation.isPending,
    error: mutation.isError ? FAILED[mutation.variables.action] : '',
    reset: mutation.reset,
    run: (action: InboxAction, ids: string[]) => {
      if (!queryClient.isMutating({ mutationKey }) && ids.length > 0) {
        mutation.mutate({ action, ids })
      }
    },
  }
}

/** What each removal does, for its confirmation dialog. */
function removalCopy(action: InboxRemoval, count: number) {
  const one = count === 1
  if (action === 'discard') {
    return {
      busy: 'Discarding…',
      confirm: 'Discard',
      description: `${
        one
          ? "Deletes the item and its image. Taste remembers the source so agents won't save it again."
          : "Deletes the items and their images. Taste remembers their sources so agents won't save them again."
      } You can undo that in Discarded.`,
      title: `Discard ${plural(count)}?`,
    }
  }
  return {
    busy: 'Deleting…',
    confirm: 'Delete permanently',
    description: `${
      one
        ? 'Permanently deletes the item and its image.'
        : 'Permanently deletes the items and their images.'
    } Taste does not remember ${one ? 'it' : 'them'}, so agents may save ${one ? 'it' : 'them'} again.`,
    title: `Delete ${plural(count)}?`,
  }
}

/** Asks before discarding or deleting `count` inbox items. */
export function InboxRemovalDialog({
  action,
  busy,
  count,
  error,
  onCancel,
  onConfirm,
  open,
}: {
  action: InboxRemoval
  /** The removal is running: the dialog stays open until it settles. */
  busy: boolean
  count: number
  error: string
  onCancel: () => void
  onConfirm: () => void
  open: boolean
}) {
  const copy = removalCopy(action, count)
  return (
    <AlertDialog
      onOpenChange={next => {
        if (!(next || busy)) {
          onCancel()
        }
      }}
      open={open}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{copy.title}</AlertDialogTitle>
          <AlertDialogDescription>{copy.description}</AlertDialogDescription>
        </AlertDialogHeader>
        {error ? <p role='alert'>{error}</p> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={onConfirm}
            variant='destructive'
          >
            {busy ? copy.busy : copy.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
