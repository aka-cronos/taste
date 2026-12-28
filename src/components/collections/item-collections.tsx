import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useId } from 'react'
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from '@/components/ui/combobox'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import type { ItemCollection } from '@/lib/collections/model'
import { setCollectionMembership } from '@/lib/collections/server'
import { itemCollectionsQuery } from '@/lib/queries'

/**
 * The collections an item is in. Picking or removing one saves at once, apart
 * from the item's own edits.
 */
export function ItemCollections({
  email,
  itemId,
}: {
  email: string
  itemId: string
}) {
  const id = useId()
  const anchor = useComboboxAnchor()
  const queryClient = useQueryClient()
  const query = itemCollectionsQuery(email, itemId)
  const { data, isError } = useQuery(query)
  const change = useMutation({
    mutationFn: async (changed: ItemCollection) => {
      const { id: collectionId, member } = changed
      await setCollectionMembership({ data: { collectionId, itemId, member } })
      const { queryKey } = query
      // A refresh from before the change would overwrite it with older data.
      await queryClient.cancelQueries({ exact: true, queryKey })
      // Before MutationCache.onSuccess refetches it, which can fail.
      queryClient.setQueryData(queryKey, loaded =>
        loaded?.map(collection =>
          collection.id === collectionId ? changed : collection,
        ),
      )
    },
  })
  // A failed refetch keeps the loaded collections.
  if (isError && !data) {
    return (
      <p className='text-destructive text-sm' role='alert'>
        Could not load the collections. Please try again.
      </p>
    )
  }
  if (data?.length === 0) {
    return (
      <p className='text-muted-foreground text-sm'>
        No collections yet.{' '}
        <Link className='underline underline-offset-4' to='/collections'>
          Create one
        </Link>{' '}
        to group items by theme or project.
      </p>
    )
  }
  // Show the change while it saves; a failure brings the stored state back.
  const collections = (data ?? []).map(collection =>
    change.isPending && collection.id === change.variables.id
      ? change.variables
      : collection,
  )
  const members = collections.filter(({ member }) => member)
  return (
    <Field data-invalid={change.isError}>
      <FieldLabel htmlFor={id}>Collections</FieldLabel>
      <Combobox
        autoHighlight
        disabled={!data}
        isItemEqualToValue={(a: ItemCollection, b: ItemCollection) =>
          a.id === b.id
        }
        items={collections}
        itemToStringLabel={({ name }: ItemCollection) => name}
        multiple
        onValueChange={next => {
          // One pick or removal at a time.
          const changed = collections.find(
            ({ id: collectionId, member }) =>
              member !== next.some(({ id: nextId }) => nextId === collectionId),
          )
          if (changed) {
            change.mutate({ ...changed, member: !changed.member })
          }
        }}
        readOnly={change.isPending}
        value={members}
      >
        <ComboboxChips ref={anchor}>
          <ComboboxValue>
            {(values: ItemCollection[]) =>
              values.map(collection => (
                <ComboboxChip
                  key={collection.id}
                  removeLabel={`Remove from ${collection.name}`}
                >
                  {collection.name}
                </ComboboxChip>
              ))
            }
          </ComboboxValue>
          <ComboboxChipsInput
            aria-describedby={change.isError ? `${id}-error` : undefined}
            aria-invalid={change.isError}
            id={id}
            placeholder={data ? 'Add to a collection' : 'Loading…'}
          />
        </ComboboxChips>
        <ComboboxContent anchor={anchor}>
          <ComboboxEmpty>No collection with that name.</ComboboxEmpty>
          <ComboboxList>
            {(collection: ItemCollection) => (
              <ComboboxItem key={collection.id} value={collection}>
                {collection.name}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {change.isError ? (
        <FieldError id={`${id}-error`}>
          Could not update the collections. Please try again.
        </FieldError>
      ) : null}
    </Field>
  )
}
