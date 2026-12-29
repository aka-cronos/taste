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
import { itemCountLabel } from '@/lib/items/model'
import { isRequestPending } from '@/lib/query-client'

export type InboxRemoval = 'discard' | 'delete'
export type InboxAction = 'publish' | InboxRemoval

/** What the inbox holds for review: how to act on it and what to call it. */
export interface ReviewSubject {
  /** "1 item", "2 items". */
  countLabel: (count: number) => string
  /** Each acts on the ids it can and returns how many it changed. */
  handlers: Record<
    InboxAction,
    (options: { data: { ids: string[] } }) => Promise<number>
  >
  /** Where publishing puts it. */
  publishedTo: string
  /** What each removal does to one or to several. */
  removals: Record<InboxRemoval, (one: boolean) => string>
}

export const itemReview: ReviewSubject = {
  countLabel: itemCountLabel,
  handlers: {
    delete: deleteInbox,
    discard: discardInbox,
    publish: publishInbox,
  },
  publishedTo: 'your gallery',
  removals: {
    delete: one =>
      one
        ? 'Permanently deletes the item and its image. Taste does not remember it, so agents may save it again.'
        : 'Permanently deletes the items and their images. Taste does not remember them, so agents may save them again.',
    discard: one =>
      `${
        one
          ? "Deletes the item and its image. Taste remembers the source so agents won't save it again."
          : "Deletes the items and their images. Taste remembers their sources so agents won't save them again."
      } You can undo that in Discarded.`,
  },
}

function doneMessage(
  { countLabel, publishedTo }: ReviewSubject,
  action: InboxAction,
  count: number,
) {
  const changed = countLabel(count)
  return {
    delete: `Deleted ${changed}.`,
    discard: `Discarded ${changed}.`,
    publish: `Published ${changed} to ${publishedTo}.`,
  }[action]
}

const FAILED: Record<InboxAction, string> = {
  delete: 'Could not delete. Please try again.',
  discard: 'Could not discard. Please try again.',
  publish: 'Could not publish. Please try again.',
}

/**
 * Publishes, discards or deletes what waits in the inbox, and reports how many the server
 * changed. One request runs at a time per `mutationKey`. `onDone` runs before
 * the app's data is refreshed, so it can leave an item that is now gone.
 */
export function useInboxAction({
  mutationKey,
  onDone,
  subject,
}: {
  mutationKey: readonly unknown[]
  onDone: (action: InboxAction, ids: string[]) => unknown
  subject: ReviewSubject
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
      const changedCount = await subject.handlers[action]({ data: { ids } })
      toast.success(doneMessage(subject, action, changedCount))
      await onDone(action, ids)
    },
  })
  return {
    busy: mutation.isPending,
    error: mutation.isError ? FAILED[mutation.variables.action] : '',
    reset: mutation.reset,
    run: (action: InboxAction, ids: string[]) => {
      if (!isRequestPending(queryClient, mutationKey) && ids.length > 0) {
        mutation.mutate({ action, ids })
      }
    },
  }
}

const REMOVAL_LABELS: Record<
  InboxRemoval,
  { busy: string; confirm: string; verb: string }
> = {
  delete: { busy: 'Deleting…', confirm: 'Delete permanently', verb: 'Delete' },
  discard: { busy: 'Discarding…', confirm: 'Discard', verb: 'Discard' },
}

/** Asks before discarding or deleting `count` of what waits in the inbox. */
export function InboxRemovalDialog({
  action,
  busy,
  count,
  error,
  onCancel,
  onConfirm,
  open,
  subject,
}: {
  action: InboxRemoval
  /** The removal is running: the dialog stays open until it settles. */
  busy: boolean
  count: number
  error: string
  onCancel: () => void
  onConfirm: () => void
  open: boolean
  subject: ReviewSubject
}) {
  const labels = REMOVAL_LABELS[action]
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
          <AlertDialogTitle>
            {`${labels.verb} ${subject.countLabel(count)}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {subject.removals[action](count === 1)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error ? <p role='alert'>{error}</p> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={onConfirm}
            variant='destructive'
          >
            {busy ? labels.busy : labels.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
