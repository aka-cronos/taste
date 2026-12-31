import { createFileRoute } from '@tanstack/react-router'
import { NotFound } from '@/components/not-found'
import { SettingsContent } from '@/components/settings/settings-content'
import { requireOwnerRoute } from '@/lib/auth/owner-route'
import { useOwner } from '@/lib/auth/use-owner'
import { agentsQuery } from '@/lib/queries'

export const Route = createFileRoute('/settings')({
  beforeLoad: requireOwnerRoute,
  component: SettingsPage,
  head: () => ({ meta: [{ title: 'Settings · Taste' }] }),
  loader: async ({ context }) => {
    // The section reports a failed load itself; the page still renders.
    await context.queryClient
      .ensureQueryData({
        ...agentsQuery(context.owner.email),
        revalidateIfStale: true,
      })
      .catch(() => undefined)
  },
  notFoundComponent: () => <NotFound />,
})

function SettingsPage() {
  const owner = useOwner()
  return owner ? (
    <main className='mx-auto max-w-xl px-4 py-6'>
      <h1 className='font-heading mb-6 text-2xl font-semibold tracking-tight'>
        Settings
      </h1>
      <SettingsContent email={owner.email} />
    </main>
  ) : (
    <NotFound />
  )
}
