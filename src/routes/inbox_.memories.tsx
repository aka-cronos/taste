import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, notFound } from '@tanstack/react-router'
import type { ItemPanelSearch } from '@/components/gallery/item-panel'
import {
  itemPanelSearchSchema,
  prefetchPanelItem,
} from '@/components/gallery/item-panel'
import { MemoriesView } from '@/components/inbox/memories-view'
import { NotFound } from '@/components/not-found'
import { useOwner } from '@/lib/auth/use-owner'
import { memoriesQuery } from '@/lib/queries'

export const Route = createFileRoute('/inbox_/memories')({
  validateSearch: itemPanelSearchSchema,
  // Memories are private; everyone else gets a plain not-found page.
  beforeLoad: ({ context }) => {
    if (!context.owner) {
      throw notFound()
    }
  },
  component: MemoriesPage,
  head: () => ({ meta: [{ title: 'Pending memories · Taste' }] }),
  loader: async ({ context, deps }) => {
    if (!context.owner) {
      throw notFound()
    }
    await Promise.all([
      context.queryClient.ensureQueryData({
        ...memoriesQuery(context.owner.email, 'inbox'),
        revalidateIfStale: true,
      }),
      prefetchPanelItem(context, deps.item),
    ])
  },
  loaderDeps: ({ search }: { search: ItemPanelSearch }) => ({
    item: search.item,
  }),
  notFoundComponent: () => <NotFound />,
})

function MemoriesPage() {
  const owner = useOwner()
  return owner ? <MemoriesData email={owner.email} /> : <NotFound />
}

function MemoriesData({ email }: { email: string }) {
  const { data } = useSuspenseQuery(memoriesQuery(email, 'inbox'))
  return <MemoriesView memories={data} />
}
