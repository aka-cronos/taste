import { useMutation } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowLeftIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { CollectionForm } from '@/components/collections/collection-form'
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
import type { CollectionSummary } from '@/lib/collections/model'
import { deleteCollection, updateCollection } from '@/lib/collections/server'
import { itemCountLabel } from '@/lib/items/model'

function DeleteCollection({ id }: { id: string }) {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const remove = useMutation({
    mutationFn: async () => {
      await deleteCollection({ data: { id } })
      toast.success('Collection deleted.')
      // Leave the page before the app's data is refreshed without it.
      await navigate({ ignoreBlocker: true, replace: true, to: '/collections' })
    },
  })
  return (
    <AlertDialog
      onOpenChange={next => {
        if (!remove.isPending) {
          remove.reset()
          setOpen(next)
        }
      }}
      open={open}
    >
      <AlertDialogTrigger render={<Button variant='destructive' />}>
        Delete collection
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this collection?</AlertDialogTitle>
          <AlertDialogDescription>
            Its items stay in your gallery and inbox, with their tags. This
            cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.isError ? (
          <p role='alert'>Could not delete the collection. Please try again.</p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
            variant='destructive'
          >
            {remove.isPending ? 'Deleting…' : 'Delete collection'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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
