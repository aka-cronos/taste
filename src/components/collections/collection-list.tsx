import { Link, useNavigate } from '@tanstack/react-router'
import { LibraryIcon } from 'lucide-react'
import { toast } from 'sonner'
import { CollectionForm } from '@/components/collections/collection-form'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty'
import type { CollectionSummary } from '@/lib/collections/model'
import { createCollection } from '@/lib/collections/server'
import { itemCountLabel } from '@/lib/items/model'

function CollectionCard({
  collection: { count, cover, description, id, name },
}: {
  collection: CollectionSummary
}) {
  return (
    <li>
      <Link
        className='bg-card text-card-foreground focus-visible:ring-ring/50 hover:border-foreground/30 block h-full overflow-hidden rounded-xl border transition-colors outline-none focus-visible:ring-3'
        params={{ id }}
        to='/collections/$id'
      >
        {cover ? (
          <img
            alt=''
            className='bg-muted block aspect-4/3 w-full object-cover'
            decoding='async'
            height={cover.height ?? undefined}
            loading='lazy'
            src={cover.previewUrl ?? cover.url}
            width={cover.width ?? undefined}
          />
        ) : (
          <div
            className='bg-muted text-muted-foreground flex aspect-4/3 w-full items-center justify-center'
            data-cover-fallback
          >
            <LibraryIcon aria-hidden className='size-8' />
          </div>
        )}
        <div className='flex flex-col gap-1 p-3'>
          <h2 className='leading-snug font-medium wrap-anywhere'>{name}</h2>
          <p className='text-muted-foreground text-xs'>
            {itemCountLabel(count)}
          </p>
          {description ? (
            <p className='text-muted-foreground line-clamp-2 text-sm wrap-anywhere'>
              {description}
            </p>
          ) : null}
        </div>
      </Link>
    </li>
  )
}

/** The owner's collections, with a way to create one. */
export function CollectionList({
  collections,
}: {
  collections: CollectionSummary[]
}) {
  const navigate = useNavigate()
  return (
    <main className='mx-auto max-w-6xl px-4 py-6'>
      <header className='mb-6 flex flex-wrap items-center justify-between gap-3'>
        <div className='flex flex-col gap-1'>
          <h1 className='font-heading text-2xl font-semibold tracking-tight'>
            Collections
          </h1>
          <p className='text-muted-foreground text-sm'>
            Only you can see your collections.
          </p>
        </div>
        <CollectionForm
          onSave={async fields => {
            const { id } = await createCollection({ data: fields })
            toast.success('Collection created.')
            await navigate({
              ignoreBlocker: true,
              params: { id },
              to: '/collections/$id',
            })
          }}
          submitLabel='Create collection'
          title='New collection'
        />
      </header>
      {collections.length ? (
        <ul
          aria-label='Collections'
          className='grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4'
        >
          {collections.map(collection => (
            <CollectionCard collection={collection} key={collection.id} />
          ))}
        </ul>
      ) : (
        <Empty className='py-24'>
          <EmptyHeader>
            <EmptyTitle className='text-base'>No collections yet</EmptyTitle>
            <EmptyDescription>
              Group items by theme or project. Create a collection, then add
              items to it from their detail view.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </main>
  )
}
