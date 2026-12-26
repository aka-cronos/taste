import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { AddItem } from '@/components/gallery/add-item'
import { GalleryFilters } from '@/components/gallery/gallery-filters'
import { GalleryGrid } from '@/components/gallery/gallery-grid'
import {
  itemPanelSearchSchema,
  prefetchPanelItem,
  useItemPanel,
} from '@/components/gallery/item-panel'
import { LazyItemDrawer } from '@/components/gallery/lazy-item-drawer'
import { settingsSearchSchema } from '@/components/settings/settings-panel'
import { useOwner } from '@/lib/auth/use-owner'
import { galleryFiltersSchema } from '@/lib/items/search'
import {
  galleryQuery,
  isOnScreen,
  ownerTagsQuery,
  tagsQuery,
} from '@/lib/queries'

const gallerySearchSchema = galleryFiltersSchema
  .and(
    z
      .object({ error: z.string().trim().optional().catch(undefined) })
      .catch({})
      .transform(({ error }) => (error ? { error } : {})),
  )
  .and(itemPanelSearchSchema)
  // The root validates it too, but the middleware below drops every param this
  // schema does not name, which would close the Settings drawer.
  .and(settingsSearchSchema)

type GallerySearch = z.output<typeof gallerySearchSchema>

function galleryLoaderDeps({ search }: { search: GallerySearch }) {
  return { filters: galleryFiltersSchema.parse(search), item: search.item }
}

export const Route = createFileRoute('/')({
  component: GalleryPage,
  loader: async ({ deps, context }) => {
    if (deps.item) {
      // Links preload on intent, so the code comes before the card is pressed.
      LazyItemDrawer.preload()
    }
    const list = galleryQuery(deps.filters)
    const revalidateIfStale = !isOnScreen(context.queryClient, list.queryKey)
    await Promise.all([
      context.queryClient.ensureInfiniteQueryData({
        ...list,
        revalidateIfStale,
      }),
      context.queryClient.ensureQueryData({
        ...tagsQuery(),
        revalidateIfStale,
      }),
      prefetchPanelItem(context, deps.item),
    ])
  },
  loaderDeps: galleryLoaderDeps,
  search: {
    middlewares: [
      ({ search, next }) => gallerySearchSchema.parse(next(search)),
    ],
  },
  validateSearch: gallerySearchSchema,
})

function GalleryPage() {
  const owner = useOwner()
  const filters = galleryFiltersSchema.parse(Route.useSearch())
  const panel = useItemPanel()
  const { data: tags } = useSuspenseQuery(tagsQuery())
  // The add form suggests every tag in use, inbox-only ones included.
  const { data: ownerTags = [] } = useQuery({
    ...ownerTagsQuery(owner?.email ?? ''),
    enabled: Boolean(owner),
  })
  const navigate = Route.useNavigate()
  return (
    <main className='mx-auto max-w-6xl px-4 py-6'>
      <h1 className='sr-only'>Taste</h1>
      {owner ? (
        <AddItem
          onOpenChange={(open, options) =>
            open ? panel.openAdd() : panel.close(options)
          }
          open={panel.add}
          tags={ownerTags}
        />
      ) : null}
      <GalleryFilters
        filters={filters}
        onChange={update =>
          navigate({
            search: latest => update(galleryFiltersSchema.parse(latest)),
          })
        }
        tags={tags}
      />
      <GalleryGrid
        filtered={Boolean(filters.q || filters.type || filters.tags?.length)}
        query={galleryQuery(filters)}
      />
      <LazyItemDrawer needed={Boolean(panel.item)} />
    </main>
  )
}
