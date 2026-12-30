import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { ItemPanelSearch } from '@/components/gallery/item-panel'
import {
  itemPanelSearchSchema,
  prefetchPanelItem,
} from '@/components/gallery/item-panel'
import { MemoryList } from '@/components/memories/memory-list'
import { NotFound } from '@/components/not-found'
import { requireOwnerRoute } from '@/lib/auth/owner-route'
import { useOwner } from '@/lib/auth/use-owner'
import { memoriesQuery } from '@/lib/queries'

export const Route = createFileRoute('/memories')({
  validateSearch: itemPanelSearchSchema,
  beforeLoad: requireOwnerRoute,
  component: MemoriesPage,
  head: () => ({ meta: [{ title: 'Memories · Taste' }] }),
  loader: async ({ context, deps }) => {
    await Promise.all([
      context.queryClient.ensureQueryData({
        ...memoriesQuery(context.owner.email, 'published'),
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
  const { data } = useSuspenseQuery(memoriesQuery(email, 'published'))
  return <MemoryList memories={data} />
}
