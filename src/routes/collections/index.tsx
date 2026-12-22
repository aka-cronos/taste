import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, notFound } from '@tanstack/react-router'
import { CollectionList } from '@/components/collections/collection-list'
import { NotFound } from '@/components/not-found'
import { useOwner } from '@/lib/auth/use-owner'
import { collectionsQuery } from '@/lib/queries'

export const Route = createFileRoute('/collections/')({
  // Collections are private; everyone else gets a plain not-found page.
  beforeLoad: ({ context }) => {
    if (!context.owner) {
      throw notFound()
    }
  },
  component: CollectionsPage,
  head: () => ({ meta: [{ title: 'Collections · Taste' }] }),
  loader: async ({ context }) => {
    if (!context.owner) {
      throw notFound()
    }
    await context.queryClient.ensureQueryData({
      ...collectionsQuery(context.owner.email),
      revalidateIfStale: true,
    })
  },
  notFoundComponent: () => <NotFound />,
})

function CollectionsPage() {
  const owner = useOwner()
  return owner ? <CollectionsData email={owner.email} /> : <NotFound />
}

function CollectionsData({ email }: { email: string }) {
  const { data } = useSuspenseQuery(collectionsQuery(email))
  return <CollectionList collections={data} />
}
