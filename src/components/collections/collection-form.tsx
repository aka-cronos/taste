import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useAppForm } from '@/components/forms/app-form'
import {
  DiscardChangesDialog,
  useDiscardGuard,
} from '@/components/gallery/discard-changes'
import { GalleryDrawer } from '@/components/gallery/gallery-drawer'
import { Button } from '@/components/ui/button'
import { FieldSet } from '@/components/ui/field'
import type { CollectionFields } from '@/lib/collections/model'
import { collectionFieldsSchema } from '@/lib/collections/model'

/**
 * A button that opens the name and description of a collection, new or
 * existing, in a drawer. `onSave` runs before the app's data is refreshed.
 */
export function CollectionForm({
  initial = { description: '', name: '' },
  onSave,
  submitLabel,
  title,
  variant,
}: {
  initial?: CollectionFields
  /** Saves the fields. The drawer closes when it is done. */
  onSave: (fields: CollectionFields) => Promise<unknown>
  submitLabel: string
  /** Names both the button and the drawer. */
  title: string
  variant?: 'default' | 'outline'
}) {
  const [open, setOpen] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const save = useMutation({ mutationFn: onSave })
  const form = useAppForm({
    defaultValues: initial,
    onSubmit: async ({ value }) => {
      try {
        await save.mutateAsync(collectionFieldsSchema.parse(value))
        close()
      } catch {
        // The drawer shows the mutation's error.
      }
    },
    validators: {
      onBlur: collectionFieldsSchema,
      onSubmit: collectionFieldsSchema,
    },
  })
  const guard = useDiscardGuard({
    enabled: open,
    isBusy: () => form.state.isSubmitting,
    isDirty: () => form.state.isDirty,
  })
  function close() {
    setOpen(false)
    setConfirmClose(false)
    form.reset()
    save.reset()
  }
  return (
    <>
      <Button
        onClick={() => {
          form.reset(initial)
          setOpen(true)
        }}
        type='button'
        variant={variant}
      >
        {title}
      </Button>
      <GalleryDrawer
        onClose={() => {
          if (form.state.isSubmitting) {
            return
          }
          if (form.state.isDirty) {
            setConfirmClose(true)
          } else {
            close()
          }
        }}
        open={open}
        title={title}
      >
        {save.isError ? (
          <p className='text-destructive mb-3 text-sm' role='alert'>
            Could not save the collection. Please try again.
          </p>
        ) : null}
        <form
          noValidate
          onSubmit={async event => {
            event.preventDefault()
            await form.handleSubmit()
          }}
        >
          <FieldSet disabled={save.isPending}>
            <form.AppField name='name'>
              {field => <field.TextField autoComplete='off' label='Name' />}
            </form.AppField>
            <form.AppField name='description'>
              {field => <field.TextareaField label='Description (optional)' />}
            </form.AppField>
            <form.AppForm>
              <form.SubmitButton>{submitLabel}</form.SubmitButton>
            </form.AppForm>
          </FieldSet>
        </form>
      </GalleryDrawer>
      <DiscardChangesDialog
        onDiscard={() => {
          if (form.state.isSubmitting) {
            return
          }
          close()
          guard.resolve(true)
        }}
        onKeepEditing={() => {
          setConfirmClose(false)
          guard.resolve(false)
        }}
        open={confirmClose || guard.blocked}
      />
    </>
  )
}
