import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowLeftIcon } from 'lucide-react'
import { toast } from 'sonner'
import { CollectionForm } from '@/components/collections/collection-form'
import { ConfirmAction } from '@/components/confirm-action'
import { Button } from '@/components/ui/button'
import type { CollectionSummary } from '@/lib/collections/model'
import { deleteCollection, updateCollection } from '@/lib/collections/server'
import { itemCountLabel } from '@/lib/items/model'

function DeleteCollection({ id }: { id: string }) {
  const navigate = useNavigate()
  return (
    <ConfirmAction
      action={async () => {
        await deleteCollection({ data: { id } })
        toast.success('Collection deleted.')
        // Leave the page before the app's data is refreshed without it.
        await navigate({
          ignoreBlocker: true,
          replace: true,
          to: '/collections',
        })
      }}
      busyLabel='Deleting…'
      confirmLabel='Delete collection'
      description='Its items stay in your gallery and inbox, with their tags. This cannot be undone.'
      error='Could not delete the collection. Please try again.'
      title='Delete this collection?'
      trigger={<Button variant='destructive' />}
    />
  )
}

/** A collection's name, description and the owner's controls for it. */
export function CollectionHeader({
  collection: { count, description, id, name },
}: {
  collection: CollectionSummary
}) {
  return (
    <>
      <Link
        className='text-muted-foreground hover:text-foreground mb-6 inline-flex items-center gap-1.5 text-sm'
        to='/collections'
      >
        <ArrowLeftIcon aria-hidden className='size-4' />
        Collections
      </Link>
      <header className='mb-6 flex flex-wrap items-start justify-between gap-3'>
        <div className='flex min-w-0 flex-col gap-1'>
          <h1 className='font-heading text-2xl font-semibold tracking-tight wrap-anywhere'>
            {name}
          </h1>
          <p className='text-muted-foreground text-sm'>
            {itemCountLabel(count)} · Private, only you can see this
          </p>
          {description ? (
            <p className='max-w-prose wrap-anywhere whitespace-pre-line'>
              {description}
            </p>
          ) : null}
        </div>
        <div className='flex flex-wrap gap-2'>
          <CollectionForm
            initial={{ description, name }}
            onSave={async fields => {
              await updateCollection({ data: { id, ...fields } })
              toast.success('Collection updated.')
            }}
            submitLabel='Save changes'
            title='Edit collection'
            variant='outline'
          />
          <DeleteCollection id={id} />
        </div>
      </header>
    </>
  )
}
