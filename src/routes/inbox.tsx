import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { ItemPanelSearch } from '@/components/gallery/item-panel'
import {
  itemPanelSearchSchema,
  prefetchPanelItem,
} from '@/components/gallery/item-panel'
import { InboxView } from '@/components/inbox/inbox-view'
import { NotFound } from '@/components/not-found'
import { requireOwnerRoute } from '@/lib/auth/owner-route'
import { useOwner } from '@/lib/auth/use-owner'
import { inboxQuery, isOnScreen } from '@/lib/queries'

export const Route = createFileRoute('/inbox')({
  validateSearch: itemPanelSearchSchema,
  beforeLoad: requireOwnerRoute,
  component: InboxPage,
  head: () => ({ meta: [{ title: 'Inbox · Taste' }] }),
  loader: async ({ context, deps }) => {
    const inbox = inboxQuery(context.owner.email)
    await Promise.all([
      context.queryClient.ensureQueryData({
        ...inbox,
        revalidateIfStale: !isOnScreen(context.queryClient, inbox.queryKey),
      }),
      prefetchPanelItem(context, deps.item),
    ])
  },
  loaderDeps: ({ search }: { search: ItemPanelSearch }) => ({
    item: search.item,
  }),
  notFoundComponent: () => <NotFound />,
})

function InboxPage() {
  const owner = useOwner()
  return owner ? <InboxData email={owner.email} /> : <NotFound />
}

function InboxData({ email }: { email: string }) {
  const { count, items } = useSuspenseQuery(inboxQuery(email)).data
  return <InboxView count={count} items={items} />
}
