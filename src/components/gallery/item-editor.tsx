import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { useAppForm } from '@/components/forms/app-form'
import {
  DiscardChangesDialog,
  useDiscardGuard,
} from '@/components/gallery/discard-changes'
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
import type { ItemEditorData } from '@/lib/items/edit-input'
import { editItemSchema } from '@/lib/items/edit-input'
import {
  changeItemVisibility,
  permanentlyDeleteItem,
  saveItemEdits,
} from '@/lib/items/manage-server'

const textFields = [
  ['title', 'Title'],
  ['description', 'Description'],
  ['note', 'Note'],
  ['creditAuthor', 'Credit author'],
  ['creditUrl', 'Credit URL'],
] as const

export function ItemEditor({
  confirmDiscard = false,
  initial,
  onDeleted,
  onEditingEnd,
  startEditing = false,
  tags,
}: {
  /** Ask before navigation closes or switches the drawer with unsaved edits. */
  confirmDiscard?: boolean
  initial: ItemEditorData
  /** Where to go after deleting; the gallery by default. */
  onDeleted?: () => Promise<unknown>
  /** Called when the owner saves or cancels edits. */
  onEditingEnd?: () => unknown
  /** Open with the edit form showing, for example from the inbox. */
  startEditing?: boolean
  tags: string[]
}) {
  const router = useRouter()
  const [editing, setEditing] = useState(startEditing)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const queryClient = useQueryClient()
  const mutationKey = ['owner', 'item-actions', initial.id] as const
  const { status, ...defaultValues } = initial
  const save = useMutation({
    mutationKey,
    mutationFn: (value: typeof defaultValues) => saveItemEdits({ data: value }),
    onSuccess: async () => {
      setEditing(false)
      toast.success('Item updated.')
      await onEditingEnd?.()
    },
  })
  const visibility = useMutation({
    mutationKey,
    mutationFn: (nextStatus: ItemEditorData['status']) =>
      changeItemVisibility({
        data: {
          id: initial.id,
          status: nextStatus,
        },
      }),
    onSuccess: (_result, nextStatus) =>
      toast.success(
        nextStatus === 'inbox'
          ? 'Moved to inbox.'
          : 'Published to your gallery.',
      ),
  })
  const remove = useMutation({
    mutationKey,
    mutationFn: async () => {
      await permanentlyDeleteItem({ data: { id: initial.id } })
      setConfirmDelete(false)
      toast.success('Item permanently deleted.')
      await (onDeleted ? onDeleted() : router.navigate({ to: '/' }))
    },
  })
  const actionBusy = visibility.isPending || remove.isPending
  const message =
    save.error || visibility.error
      ? 'Could not update the item. Please try again.'
      : ''
  const deleteMessage = remove.error
    ? 'Could not delete the item. Please try again.'
    : ''
  const form = useAppForm({
    defaultValues,
    onSubmit: async ({ value }) => {
      if (queryClient.isMutating({ mutationKey })) {
        return
      }
      await save.mutateAsync(value).catch(() => undefined)
    },
    validators: { onBlur: editItemSchema, onSubmit: editItemSchema },
  })
  const guard = useDiscardGuard({
    enabled: confirmDiscard,
    isBusy: () =>
      form.state.isSubmitting || queryClient.isMutating({ mutationKey }) > 0,
    isDirty: () => editing && form.state.isDirty,
  })
  const deleteLabel = remove.isPending ? 'Deleting…' : 'Delete permanently'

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
                onClick={() => {
                  setEditing(!editing)
                  form.reset(defaultValues)
                  save.reset()
                  visibility.reset()
                  if (editing) {
                    onEditingEnd?.()
                  }
                }}
                type='button'
                variant='outline'
              >
                {editing ? 'Cancel editing' : 'Edit item'}
              </Button>
              <Button
                aria-describedby={editing ? 'visibility-help' : undefined}
                disabled={disabled || editing}
                onClick={() => {
                  if (
                    queryClient.isMutating({ mutationKey }) ||
                    form.state.isSubmitting
                  ) {
                    return
                  }
                  visibility.mutate(
                    status === 'published' ? 'inbox' : 'published',
                  )
                }}
                type='button'
                variant='outline'
              >
                {status === 'published' ? 'Move to inbox' : 'Publish item'}
              </Button>
            </div>
            {editing ? (
              <p className='text-muted-foreground text-sm' id='visibility-help'>
                Save or cancel your edits before changing visibility.
              </p>
            ) : null}
            {editing ? (
              <form
                noValidate
                onSubmit={async event => {
                  event.preventDefault()
                  if (
                    queryClient.isMutating({ mutationKey }) ||
                    form.state.isSubmitting
                  ) {
                    return
                  }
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
                            maxLength={10_000}
                          />
                        ) : (
                          <field.TextField label={label} maxLength={10_000} />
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
            ) : null}
            <AlertDialog
              onOpenChange={open => {
                if (
                  !(
                    queryClient.isMutating({ mutationKey }) ||
                    form.state.isSubmitting
                  )
                ) {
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
                {deleteMessage ? <p role='alert'>{deleteMessage}</p> : null}
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={disabled}>
                    Cancel
                  </AlertDialogCancel>
                  <AlertDialogAction
                    disabled={disabled}
                    onClick={() => {
                      if (
                        queryClient.isMutating({ mutationKey }) ||
                        form.state.isSubmitting
                      ) {
                        return
                      }
                      remove.mutate()
                    }}
                    variant='destructive'
                  >
                    {deleteLabel}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            {message && !confirmDelete ? <p role='alert'>{message}</p> : null}
            <DiscardChangesDialog
              onDiscard={() => {
                if (
                  queryClient.isMutating({ mutationKey }) ||
                  form.state.isSubmitting
                ) {
                  return
                }
                form.reset(defaultValues)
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
