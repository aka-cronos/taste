import { createFileRoute, notFound } from '@tanstack/react-router'
import { NotFound } from '@/components/not-found'
import { SettingsContent } from '@/components/settings/settings-content'
import { useOwner } from '@/lib/auth/use-owner'
import { agentsQuery, memoriesQuery } from '@/lib/queries'

export const Route = createFileRoute('/settings')({
  // Only the owner has settings; everyone else gets a plain not-found page.
  beforeLoad: ({ context }) => {
    if (!context.owner) {
      throw notFound()
    }
  },
  component: SettingsPage,
  head: () => ({ meta: [{ title: 'Settings · Taste' }] }),
  loader: async ({ context }) => {
    if (!context.owner) {
      throw notFound()
    }
    // Each section reports a failed load itself; the page still renders.
    await Promise.allSettled([
      context.queryClient.ensureQueryData({
        ...agentsQuery(context.owner.email),
        revalidateIfStale: true,
      }),
      context.queryClient.ensureQueryData({
        ...memoriesQuery(context.owner.email, 'published'),
        revalidateIfStale: true,
      }),
    ])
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
