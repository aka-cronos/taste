import { useMutation } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useState } from 'react'
import { toast } from 'sonner'
import { useAppForm } from '@/components/forms/app-form'
import {
  DiscardChangesDialog,
  useDiscardGuard,
} from '@/components/gallery/discard-changes'
import { GalleryDrawer } from '@/components/gallery/gallery-drawer'
import { FieldSet } from '@/components/ui/field'
import { addManualItem } from '@/lib/items/add'
import type { ItemFormValues } from '@/lib/items/intake-schema'
import {
  GENERIC_SAVE_ERROR,
  IMAGE_TYPES,
  isAllowedImageFile,
  itemFormSchema,
} from '@/lib/items/intake-schema'

const defaultValues: ItemFormValues = {
  description: '',
  image: undefined,
  note: '',
  sourceUrl: '',
  tags: '',
  type: 'link',
}
function ImagePreview({ file }: { file: File | undefined }) {
  const [source, setSource] = useState<string>()
  useEffect(() => {
    if (!(file && isAllowedImageFile(file))) {
      setSource(undefined)
      return
    }
    const url = URL.createObjectURL(file)
    setSource(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return source ? (
    <img
      alt='Selected upload preview'
      className='h-64 max-w-full rounded-md object-contain'
      height={256}
      src={source}
      width={512}
    />
  ) : null
}

/** What was pasted on the page, for the add form to start from. */
export type PastedItem =
  | { file: File; type: 'image' }
  | { text: string; type: 'link' | 'note' }

/**
 * The add form in its drawer. Each new `pasted` value fills the form in, unless
 * a save is running.
 */
export function AddItemDrawer({
  onOpenChange: setOpen,
  open,
  pasted,
  tags,
}: {
  onOpenChange: (open: boolean, options?: { ignoreBlocker?: boolean }) => void
  open: boolean
  pasted?: PastedItem
  tags: string[]
}) {
  const [confirmClose, setConfirmClose] = useState(false)
  const mutation = useMutation({
    mutationFn: (value: ItemFormValues) => {
      const data = new FormData()
      for (const [key, entry] of Object.entries(value)) {
        if (entry !== undefined) {
          data.set(key, entry)
        }
      }
      return addManualItem({ data })
    },
    onSuccess: result => {
      if ('fieldErrors' in result) {
        return
      }
      const duplicateMessage =
        result.item.status === 'inbox'
          ? 'Already in your inbox. New tags merged.'
          : 'Already saved. New tags merged.'
      toast.success(
        result.duplicate ? duplicateMessage : 'Published to your gallery.',
      )
    },
  })
  const message = mutation.error
    ? mutation.error.message || GENERIC_SAVE_ERROR
    : ''
  const form = useAppForm({
    defaultValues,
    onSubmit: () => {
      form.reset()
      setOpen(false, { ignoreBlocker: true })
    },
    validators: {
      onBlur: itemFormSchema,
      onSubmit: itemFormSchema,
      onSubmitAsync: async ({ value }) => {
        const result = await mutation.mutateAsync(value)
        return 'fieldErrors' in result
          ? { fields: result.fieldErrors }
          : undefined
      },
    },
  })
  const guard = useDiscardGuard({
    enabled: open,
    isBusy: () => form.state.isSubmitting,
    isDirty: () => form.state.isDirty,
  })
  function discard() {
    form.reset()
    mutation.reset()
  }
  function changeType(type: ItemFormValues['type']) {
    form.setFieldValue('type', type)
    form.resetField('sourceUrl')
    form.resetField('note')
    form.resetField('image')
    mutation.reset()
  }
  function chooseImage(file: File) {
    if (form.state.values.type !== 'image') {
      changeType('image')
    }
    form.setFieldValue('image', file)
    form.setFieldMeta('image', meta => ({
      ...meta,
      isBlurred: true,
      isTouched: true,
    }))
    form.validateField('image', 'blur')
  }
  const fillIn = useEffectEvent((item: PastedItem) => {
    if (form.state.isSubmitting) {
      return
    }
    if (item.type === 'image') {
      chooseImage(item.file)
      return
    }
    changeType(item.type)
    form.setFieldValue(item.type === 'link' ? 'sourceUrl' : 'note', item.text)
  })
  useEffect(() => {
    if (pasted) {
      fillIn(pasted)
    }
  }, [pasted])
  return (
    <>
      <GalleryDrawer
        onClose={() => {
          if (form.state.isSubmitting) {
            return
          }
          if (form.state.isDirty) {
            setConfirmClose(true)
          } else {
            setOpen(false)
          }
        }}
        open={open}
        title='Add item'
      >
        {message ? (
          <p className='text-destructive mb-3 text-sm' role='alert'>
            {message}
          </p>
        ) : null}
        <form.Subscribe
          selector={state => [state.values.type, state.isSubmitting] as const}
        >
          {([type, busy]) => (
            <form
              noValidate
              onSubmit={async event => {
                event.preventDefault()
                if (form.state.isSubmitting) {
                  return
                }
                await form.handleSubmit()
              }}
            >
              <FieldSet disabled={busy}>
                <form.AppField name='type'>
                  {field => (
                    <field.OptionGroupField
                      disabled={busy}
                      label='Item type'
                      onValueChange={changeType}
                      options={[
                        { label: 'Link', value: 'link' },
                        { label: 'Image', value: 'image' },
                        { label: 'Note', value: 'note' },
                      ]}
                    />
                  )}
                </form.AppField>
                {type === 'image' ? (
                  <form.AppField name='image'>
                    {field => (
                      <>
                        <field.FileField
                          accept={IMAGE_TYPES.join(',')}
                          dropLabel='Drop an image here or choose a file'
                          label='Image'
                          onFile={chooseImage}
                        />
                        <ImagePreview file={field.state.value} />
                      </>
                    )}
                  </form.AppField>
                ) : null}
                {type === 'link' ? (
                  <form.AppField name='sourceUrl'>
                    {field => (
                      <field.TextField label='URL' placeholder='https://…' />
                    )}
                  </form.AppField>
                ) : null}
                {type === 'note' ? (
                  <form.AppField name='note'>
                    {field => <field.TextareaField label='Note' />}
                  </form.AppField>
                ) : null}
                <form.AppField name='tags'>
                  {field => (
                    <field.TagsField
                      disabled={busy}
                      label='Tags'
                      suggestions={tags}
                    />
                  )}
                </form.AppField>
                <form.AppField name='description'>
                  {field => <field.TextareaField label='Description' />}
                </form.AppField>
                {type === 'note' ? null : (
                  <form.AppField name='note'>
                    {field => <field.TextareaField label='Note' />}
                  </form.AppField>
                )}
                <form.AppForm>
                  <form.SubmitButton>Publish item</form.SubmitButton>
                </form.AppForm>
              </FieldSet>
            </form>
          )}
        </form.Subscribe>
      </GalleryDrawer>
      <DiscardChangesDialog
        onDiscard={() => {
          if (form.state.isSubmitting) {
            return
          }
          discard()
          if (guard.blocked) {
            guard.resolve(true)
          } else {
            setConfirmClose(false)
            setOpen(false)
          }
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
