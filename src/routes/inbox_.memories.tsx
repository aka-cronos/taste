import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { ItemPanelSearch } from '@/components/gallery/item-panel'
import {
  itemPanelSearchSchema,
  prefetchPanelItem,
} from '@/components/gallery/item-panel'
import { MemoriesView } from '@/components/inbox/memories-view'
import { NotFound } from '@/components/not-found'
import { requireOwnerRoute } from '@/lib/auth/owner-route'
import { useOwner } from '@/lib/auth/use-owner'
import { memoriesQuery } from '@/lib/queries'

export const Route = createFileRoute('/inbox_/memories')({
  validateSearch: itemPanelSearchSchema,
  beforeLoad: requireOwnerRoute,
  component: MemoriesPage,
  head: () => ({ meta: [{ title: 'Pending memories · Taste' }] }),
  loader: async ({ context, deps }) => {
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
