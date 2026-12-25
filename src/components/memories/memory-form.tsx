import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
} from '@tanstack/react-query'
import type { ParsedLocation } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { useAppForm } from '@/components/forms/app-form'
import {
  DiscardChangesDialog,
  useDiscardGuard,
} from '@/components/gallery/discard-changes'
import { Button } from '@/components/ui/button'
import { FieldSet } from '@/components/ui/field'
import { useDebounced } from '@/hooks/use-debounced'
import type { ItemSummary } from '@/lib/items/model'
import { itemSummary } from '@/lib/items/model'
import type { MemoryView } from '@/lib/memories/model'
import { MEMORY_EVIDENCE_MAX, memoryDraftSchema } from '@/lib/memories/model'
import { createMemory, editMemory } from '@/lib/memories/server'
import { galleryQuery } from '@/lib/queries'

const SEARCH_DELAY = 250
/** What the picker says when it has nothing to offer. */
const PICKER_EMPTY = {
  error: 'Could not load your items.',
  pending: 'Loading items…',
  success: 'No items found. Search by whole words.',
}

/** An item or Settings opened over the page keeps it, and the draft in it. */
const pageIdentity = ({ pathname }: ParsedLocation) => pathname

/** The draft, with the items themselves so the form can show them. */
const memoryFormSchema = z.object({
  evidence: z.array(z.custom<ItemSummary>()).max(MEMORY_EVIDENCE_MAX),
  text: memoryDraftSchema.shape.text,
})
type MemoryFormValues = z.input<typeof memoryFormSchema>

/** What the picker offers: gallery items that match, newest first. */
function useItemSearch() {
  const [query, setQuery] = useState('')
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchNextPageError,
    isFetchingNextPage,
    isPlaceholderData,
    status,
  } = useInfiniteQuery({
    ...galleryQuery({ q: useDebounced(query, SEARCH_DELAY) }),
    placeholderData: keepPreviousData,
  })
  return {
    empty: PICKER_EMPTY[status],
    // The previous search's results stay up while a new one loads, but only
    // the new one can load more.
    more:
      hasNextPage && !isPlaceholderData
        ? {
            failed: isFetchNextPageError,
            load: fetchNextPage,
            loading: isFetchingNextPage,
          }
        : undefined,
    onQueryChange: setQuery,
    options: data
      ? data.pages.flatMap(page => page.items.map(itemSummary))
      : [],
    query,
  }
}

/**
 * Writes a memory, or edits `memory` in place; its status stays. Leaving the
 * page with unsaved changes asks first.
 */
export function MemoryForm({
  memory,
  onClose,
}: {
  memory?: MemoryView
  /** The memory was saved, or the owner canceled. */
  onClose: () => void
}) {
  const search = useItemSearch()
  const element = useRef<HTMLFormElement>(null)
  // The button that opened the form is gone; continue in its first field.
  useEffect(() => element.current?.querySelector('textarea')?.focus(), [])
  const save = useMutation({
    mutationFn: (value: MemoryFormValues) => {
      const draft = {
        evidence: value.evidence.map(({ id }) => id),
        text: value.text,
      }
      return memory
        ? editMemory({ data: { ...draft, id: memory.id } })
        : createMemory({ data: draft })
    },
  })
  const defaultValues: MemoryFormValues = {
    evidence: memory?.evidence ?? [],
    text: memory?.text ?? '',
  }
  const form = useAppForm({
    defaultValues,
    onSubmit: () => {
      toast.success(memory ? 'Memory updated.' : 'Added to your taste profile.')
      onClose()
    },
    validators: {
      onBlur: memoryFormSchema,
      onSubmit: memoryFormSchema,
      onSubmitAsync: async ({ value }) => {
        const result = await save.mutateAsync(value)
        return 'fieldErrors' in result
          ? { fields: result.fieldErrors }
          : undefined
      },
    },
  })
  const guard = useDiscardGuard({
    identify: pageIdentity,
    isBusy: () => form.state.isSubmitting,
    isDirty: () => form.state.isDirty,
  })
  return (
    <>
      <form
        noValidate
        onSubmit={async event => {
          event.preventDefault()
          if (!form.state.isSubmitting) {
            await form.handleSubmit()
          }
        }}
        ref={element}
      >
        <FieldSet disabled={save.isPending}>
          {save.isError ? (
            <p className='text-destructive text-sm' role='alert'>
              Could not save the memory. Please try again.
            </p>
          ) : null}
          <form.AppField name='text'>
            {field => (
              <field.TextareaField
                label='Memory'
                placeholder='Light, almost monochrome dashboards with a single accent.'
              />
            )}
          </form.AppField>
          <form.AppField name='evidence'>
            {field => (
              <field.ItemsField
                {...search}
                description={`Up to ${MEMORY_EVIDENCE_MAX} items from your gallery that show it.`}
                disabled={save.isPending}
                label='Evidence (optional)'
                max={MEMORY_EVIDENCE_MAX}
              />
            )}
          </form.AppField>
          <div className='flex gap-2'>
            <form.AppForm>
              <form.SubmitButton>Save memory</form.SubmitButton>
            </form.AppForm>
            <Button onClick={onClose} type='button' variant='outline'>
              Cancel
            </Button>
          </div>
        </FieldSet>
      </form>
      <DiscardChangesDialog
        onDiscard={() => guard.resolve(true)}
        onKeepEditing={() => guard.resolve(false)}
        open={guard.blocked}
      />
    </>
  )
}
