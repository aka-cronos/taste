import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useAppForm } from '@/components/forms/app-form'
import {
  DiscardChangesDialog,
  useDiscardGuard,
} from '@/components/gallery/discard-changes'
import { mergeLatestItem } from '@/components/gallery/item-editor-merge'
import type { InboxAction } from '@/components/inbox/inbox-actions'
import {
  InboxRemovalDialog,
  itemReview,
  useInboxAction,
} from '@/components/inbox/inbox-actions'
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
import { Button } from '@/components/ui/button'
import { FieldSet } from '@/components/ui/field'
import { useOwner } from '@/lib/auth/use-owner'
import type { ItemEditorData } from '@/lib/items/edit-input'
import { editItemSchema } from '@/lib/items/edit-input'
import { MAX_ITEM_TEXT_LENGTH } from '@/lib/items/intake-schema'
import type { ItemView } from '@/lib/items/item-view'
import { ownerItemView, withStatus } from '@/lib/items/item-view'
import {
  changeItemVisibility,
  permanentlyDeleteItem,
  saveItemEdits,
} from '@/lib/items/manage-server'
import { itemQuery } from '@/lib/queries'
import { isRequestPending, storeChange } from '@/lib/query-client'

const textFields = [
  ['title', 'Title'],
  ['description', 'Description'],
  ['note', 'Note'],
  ['creditAuthor', 'Credit author'],
  ['creditUrl', 'Credit URL'],
] as const
const fieldNames = [...textFields.map(([name]) => name), 'tags'] as const

/** The Discard button of an inbox item and its confirmation. */
function DiscardItem({
  disabled,
  id,
  mutationKey,
  onDiscarded,
}: {
  disabled: boolean
  id: string
  mutationKey: readonly unknown[]
  onDiscarded: () => unknown
}) {
  const [confirming, setConfirming] = useState(false)
  const { busy, error, reset, run } = useInboxAction({
    mutationKey,
    onDone: async () => {
      setConfirming(false)
      await onDiscarded()
    },
    subject: itemReview,
  })
  return (
    <>
      <Button
        disabled={disabled || busy}
        onClick={() => setConfirming(true)}
        type='button'
        variant='destructive'
      >
        Discard item
      </Button>
      <InboxRemovalDialog
        action='discard'
        busy={busy}
        count={1}
        error={error}
        onCancel={() => {
          setConfirming(false)
          reset()
        }}
        onConfirm={() => run('discard', [id])}
        open={confirming}
        subject={itemReview}
      />
    </>
  )
}

/**
 * The owner's controls for an item. Navigating away with unsaved edits asks
 * first, and waits for a pending action. Key it by the item's id only: a save
 * refetches the item before it settles, and a remount then would reopen the
 * form.
 */
export function ItemEditor({
  initial,
  onActed,
  onEditingEnd,
  startEditing = false,
  tags,
}: {
  initial: ItemEditorData
  /**
   * Called when an action on the item is done, before the app's data is
   * refreshed. Leave the item here when the action removed it.
   */
  onActed: (action: InboxAction) => unknown
  /**
   * Called when the owner saves or cancels edits. A save is still settling,
   * so navigate with `ignoreBlocker`.
   */
  onEditingEnd?: () => unknown
  /** Open with the edit form showing, for example from the inbox. */
  startEditing?: boolean
  tags: string[]
}) {
  const [editing, setEditing] = useState(startEditing)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const owner = useOwner()
  const queryClient = useQueryClient()
  const mutationKey = ['owner', 'item-actions', initial.id] as const
  const { status, ...defaultValues } = initial
  const storeView = (change: (view: ItemView | null) => ItemView | null) =>
    storeChange(queryClient, itemQuery(initial.id, owner?.email), change)
  const save = useMutation({
    mutationKey,
    mutationFn: async (value: typeof defaultValues) => {
      const saved = await saveItemEdits({ data: value })
      await storeView(view => view && ownerItemView(saved, view.tags))
      // Before the refresh: the owner can leave while it runs, and
      // finishing the edit after that would bring them back.
      setEditing(false)
      toast.success('Item updated.')
      await onEditingEnd?.()
    },
  })
  const publish = useInboxAction({
    mutationKey,
    onDone: async action => {
      await storeView(view => withStatus(view, 'published'))
      await onActed(action)
    },
    subject: itemReview,
  })
  const moveToInbox = useMutation({
    mutationKey,
    mutationFn: async () => {
      await changeItemVisibility({ data: { id: initial.id, status: 'inbox' } })
      await storeView(view => withStatus(view, 'inbox'))
    },
    onSuccess: () => toast.success('Moved to inbox.'),
  })
  // Leave the deleted detail before MutationCache.onSuccess refetches it.
  const onRemoved = async () => {
    setConfirmDelete(false)
    await onActed('delete')
  }
  const removeFromInbox = useInboxAction({
    mutationKey,
    onDone: onRemoved,
    subject: itemReview,
  })
  const removePublished = useMutation({
    mutationKey,
    mutationFn: async () => {
      await permanentlyDeleteItem({ data: { id: initial.id } })
      toast.success('Item permanently deleted.')
      await onRemoved()
    },
  })
  const remove =
    status === 'inbox'
      ? {
          ...removeFromInbox,
          run: () => removeFromInbox.run('delete', [initial.id]),
        }
      : {
          busy: removePublished.isPending,
          error: removePublished.isError
            ? 'Could not delete the item. Please try again.'
            : '',
          reset: removePublished.reset,
          run: () => removePublished.mutate(),
        }
  const actionBusy = publish.busy || moveToInbox.isPending || remove.busy
  const message =
    save.error || moveToInbox.error
      ? 'Could not update the item. Please try again.'
      : publish.error
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value).catch(() => undefined)
    },
    validators: { onBlur: editItemSchema, onSubmit: editItemSchema },
  })
  // The item value each field started from. The form cannot tell: `isDirty`
  // stays true after a change is undone, and `isDefaultValue` compares with the
  // refetched item, so an untouched field would look edited.
  const base = useRef(initial)
  // The item can be refetched while the form is open.
  const followItem = useCallback(() => {
    // Until the first change or blur, the form took the new defaults by itself.
    if (!form.state.isTouched) {
      base.current = initial
      return
    }
    const merged = mergeLatestItem({
      base: base.current,
      fields: fieldNames,
      latest: initial,
      values: form.state.values,
    })
    for (const name of merged.followed) {
      form.setFieldValue(name, initial[name], {
        dontUpdateMeta: true,
        dontValidate: true,
      })
    }
    base.current = merged.base
  }, [form, initial])
  useEffect(followItem, [followItem])
  function resetForm() {
    form.reset(defaultValues)
    base.current = initial
  }
  // The form keeps submitting while the app refreshes after a save, but
  // `editing` ends once the edits are stored.
  const isBusy = () =>
    isRequestPending(queryClient, mutationKey) ||
    (editing && form.state.isSubmitting)
  const guard = useDiscardGuard({
    isBusy,
    isDirty: () => editing && form.state.isDirty,
  })
  function toggleEditing() {
    setEditing(!editing)
    resetForm()
    save.reset()
    moveToInbox.reset()
    publish.reset()
    if (editing) {
      onEditingEnd?.()
    }
  }
  function toggleVisibility() {
    if (isBusy()) {
      return
    }
    if (status === 'published') {
      moveToInbox.mutate()
    } else {
      publish.run('publish', [initial.id])
    }
  }
  const deleteLabel = remove.busy ? 'Deleting…' : 'Delete permanently'

  return (
    <form.Subscribe selector={state => state.isSubmitting}>
      {submitting => {
        const disabled = actionBusy || submitting
        return (
          <section
            aria-label='Manage item'
            className='scroll-mt-4 space-y-4 border-t pt-4'
            id='edit'
          >
            <p className='text-muted-foreground text-sm'>
              {status === 'published'
                ? 'Published · visible to everyone'
                : 'Inbox · only you can see this'}
            </p>
            <div className='flex flex-wrap gap-2'>
              <Button
                disabled={disabled}
                onClick={toggleEditing}
                type='button'
                variant='outline'
              >
                {editing ? 'Cancel editing' : 'Edit item'}
              </Button>
              <Button
                aria-describedby={editing ? 'visibility-help' : undefined}
                disabled={disabled || editing}
                onClick={toggleVisibility}
                type='button'
                variant='outline'
              >
                {status === 'published' ? 'Move to inbox' : 'Publish item'}
              </Button>
            </div>
            {editing ? (
              <>
                <p
                  className='text-muted-foreground text-sm'
                  id='visibility-help'
                >
                  Save or cancel your edits before changing visibility.
                </p>
                <form
                  noValidate
                  onSubmit={async event => {
                    event.preventDefault()
                    if (isBusy()) {
                      return
                    }
                    // An edit undone since the last refetch is not an edit.
                    followItem()
                    await form.handleSubmit()
                  }}
                >
                  <FieldSet disabled={disabled}>
                    {textFields.map(([name, label]) => (
                      <form.AppField key={name} name={name}>
                        {field =>
                          name === 'description' || name === 'note' ? (
                            <field.TextareaField
                              label={label}
                              maxLength={MAX_ITEM_TEXT_LENGTH}
                            />
                          ) : (
                            <field.TextField
                              label={label}
                              maxLength={MAX_ITEM_TEXT_LENGTH}
                            />
                          )
                        }
                      </form.AppField>
                    ))}
                    <form.AppField name='tags'>
                      {field => (
                        <field.TagsField
                          disabled={disabled}
                          label='Tags'
                          suggestions={tags}
                        />
                      )}
                    </form.AppField>
                    <form.AppForm>
                      <form.SubmitButton disabled={actionBusy}>
                        Save changes
                      </form.SubmitButton>
                    </form.AppForm>
                  </FieldSet>
                </form>
              </>
            ) : null}
            <div className='flex flex-wrap gap-2'>
              {status === 'inbox' ? (
                <DiscardItem
                  disabled={disabled}
                  id={initial.id}
                  mutationKey={mutationKey}
                  onDiscarded={() => onActed('discard')}
                />
              ) : null}
              <AlertDialog
                onOpenChange={open => {
                  if (!isBusy()) {
                    remove.reset()
                    setConfirmDelete(open)
                  }
                }}
                open={confirmDelete}
              >
                <AlertDialogTrigger
                  disabled={disabled}
                  render={<Button variant='destructive' />}
                >
                  Delete item
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      Permanently delete this item?
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                      This removes the item and its stored image or cover. There
                      is no trash and this cannot be undone.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  {remove.error ? <p role='alert'>{remove.error}</p> : null}
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={disabled}>
                      Cancel
                    </AlertDialogCancel>
                    <AlertDialogAction
                      disabled={disabled}
                      onClick={() => {
                        if (isBusy()) {
                          return
                        }
                        remove.run()
                      }}
                      variant='destructive'
                    >
                      {deleteLabel}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
            {message && !confirmDelete ? <p role='alert'>{message}</p> : null}
            <DiscardChangesDialog
              onDiscard={() => {
                if (isBusy()) {
                  return
                }
                resetForm()
                guard.resolve(true)
              }}
              onKeepEditing={() => guard.resolve(false)}
              open={guard.blocked}
            />
          </section>
        )
      }}
    </form.Subscribe>
  )
}
