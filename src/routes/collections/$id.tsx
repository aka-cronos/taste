import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, notFound } from '@tanstack/react-router'
import type { z } from 'zod'
import { CollectionHeader } from '@/components/collections/collection-header'
import { GalleryFilters } from '@/components/gallery/gallery-filters'
import { GalleryGrid } from '@/components/gallery/gallery-grid'
import { ItemDrawer } from '@/components/gallery/item-drawer'
import {
  itemPanelSearchSchema,
  prefetchPanelItem,
} from '@/components/gallery/item-panel'
import { NotFound } from '@/components/not-found'
import { Field, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useOwner } from '@/lib/auth/use-owner'
import type { CollectionSort } from '@/lib/collections/model'
import {
  COLLECTION_SORTS,
  collectionSortSchema,
  DEFAULT_COLLECTION_SORT,
} from '@/lib/collections/model'
import { galleryFiltersSchema } from '@/lib/items/search'
import { loadedData } from '@/lib/loaded-data'
import {
  collectionItemsQuery,
  collectionQuery,
  isOnScreen,
} from '@/lib/queries'

const SORT_LABELS: Record<CollectionSort, string> = {
  newest: 'Newest added',
  oldest: 'Oldest added',
  'title-asc': 'Title A–Z',
  'title-desc': 'Title Z–A',
}

const collectionSearchSchema = galleryFiltersSchema
  .and(collectionSortSchema)
  .and(itemPanelSearchSchema)

type CollectionSearch = z.output<typeof collectionSearchSchema>

/**
 * What the URL asks to list. The router also hands out the params its schema
 * dropped, so read them through the schemas again.
 */
function listOf(search: CollectionSearch) {
  return {
    filters: galleryFiltersSchema.parse(search),
    sort: collectionSortSchema.parse(search).sort,
  }
}

function collectionHead(collection: { name: string } | undefined) {
  return {
    meta: collection ? [{ title: `${collection.name} · Taste` }] : [],
  }
}

export const Route = createFileRoute('/collections/$id')({
  validateSearch: collectionSearchSchema,
  // Collections are private; everyone else gets a plain not-found page, the
  // same whether or not the collection exists.
  beforeLoad: ({ context }) => {
    if (!context.owner) {
      throw notFound()
    }
  },
  component: CollectionPage,
  head: route => collectionHead(loadedData(route)),
  loader: async ({ context, deps, params }) => {
    if (!context.owner) {
      throw notFound()
    }
    const { email } = context.owner
    const { queryClient } = context
    const list = collectionItemsQuery(email, params.id, deps.filters, deps.sort)
    const onScreen = isOnScreen(queryClient, list.queryKey)
    const details = collectionQuery(email, params.id)
    const [collection] = await Promise.all([
      onScreen
        ? queryClient.ensureQueryData(details)
        : queryClient.fetchQuery(details),
      queryClient.ensureInfiniteQueryData({
        ...list,
        revalidateIfStale: !onScreen,
      }),
      prefetchPanelItem(context, deps.item),
    ])
    if (!collection) {
      throw notFound()
    }
    return { name: collection.name }
  },
  loaderDeps: ({ search }: { search: CollectionSearch }) => ({
    ...listOf(search),
    item: search.item,
  }),
  notFoundComponent: () => <NotFound />,
})

function CollectionPage() {
  const owner = useOwner()
  return owner ? <CollectionData email={owner.email} /> : <NotFound />
}

function CollectionData({ email }: { email: string }) {
  const { id } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { data: collection } = useSuspenseQuery(collectionQuery(email, id))
  if (!collection) {
    throw notFound()
  }
  const { filters, sort } = listOf(search)
  return (
    <main className='mx-auto max-w-6xl px-4 py-6'>
      <CollectionHeader collection={collection} />
      <GalleryFilters
        filters={filters}
        onChange={update =>
          navigate({
            search: latest => {
              const list = listOf(latest)
              return { ...update(list.filters), sort: list.sort }
            },
          })
        }
        searchPlaceholder='Search this collection…'
        tags={collection.tags}
      >
        <Field className='md:w-auto'>
          <FieldLabel htmlFor='collection-sort'>Sort by</FieldLabel>
          <NativeSelect
            id='collection-sort'
            onChange={event => {
              const next = collectionSortSchema.parse({
                sort: event.target.value,
              })
              navigate({
                search: latest => ({ ...listOf(latest).filters, ...next }),
              })
            }}
            value={sort ?? DEFAULT_COLLECTION_SORT}
          >
            {COLLECTION_SORTS.map(value => (
              <NativeSelectOption key={value} value={value}>
                {SORT_LABELS[value]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
      </GalleryFilters>
      <GalleryGrid
        empty='No items yet. Open an item and add it to this collection.'
        filtered={Object.keys(filters).length > 0}
        query={collectionItemsQuery(email, id, filters, sort)}
      />
      <ItemDrawer />
    </main>
  )
}
