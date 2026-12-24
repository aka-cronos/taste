import type { QueryClient } from '@tanstack/react-query'
import { useMutation, useSuspenseQuery } from '@tanstack/react-query'
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  Scripts,
  useLocation,
  useRouteContext,
} from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { SettingsDrawer } from '@/components/settings/settings-drawer'
import { settingsSearchSchema } from '@/components/settings/settings-panel'
import { SiteFooter } from '@/components/site-footer'
import { SiteHeader } from '@/components/site-header'
import { Toaster } from '@/components/ui/sonner'
import { authClient } from '@/lib/auth/client'
import { NOT_AUTHORIZED, NOT_AUTHORIZED_MESSAGE } from '@/lib/auth/owner'
import { bootstrapQuery } from '@/lib/queries'
import { signOutMutationKey } from '@/lib/query-client'
import { themeInitScript } from '@/lib/theme'
import appCss from '@/styles.css?url'

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()(
  {
    beforeLoad: async ({ context }) => {
      await context.queryClient.ensureQueryData(bootstrapQuery())
      return context.queryClient.fetchQuery(bootstrapQuery())
    },
    component: RootLayout,
    head: () => ({
      links: [{ href: appCss, rel: 'stylesheet' }],
      meta: [
        { charSet: 'utf-8' },
        { content: 'width=device-width, initial-scale=1', name: 'viewport' },
        { title: 'Taste' },
        { content: 'A personal reference gallery.', name: 'description' },
      ],
    }),
    shellComponent: RootDocument,
    // Settings open over any page.
    validateSearch: settingsSearchSchema,
  },
)

function authErrorMessage(error: unknown) {
  if (!error) {
    return null
  }
  return error === NOT_AUTHORIZED
    ? NOT_AUTHORIZED_MESSAGE
    : 'Sign-in failed. Please try again.'
}

function RootLayout() {
  const { queryClient } = useRouteContext({ from: '__root__' })
  const mutationKey = signOutMutationKey
  const signOut = useMutation({
    mutationKey,
    mutationFn: async () => {
      await authClient.signOut({ fetchOptions: { throw: true } })
    },
    onError: () => toast.error('Could not sign out. Please try again.'),
  })
  const {
    data: { owner, inboxCount, contactUrl },
  } = useSuspenseQuery(bootstrapQuery())
  const authError = useLocation({
    select: location =>
      authErrorMessage(
        'error' in location.search ? location.search.error : undefined,
      ),
  })

  return (
    <>
      <SiteHeader
        authError={owner ? null : authError}
        inboxCount={inboxCount}
        isSigningOut={signOut.isPending}
        onSignIn={() =>
          authClient.signIn.social({
            callbackURL: '/',
            errorCallbackURL: '/',
            provider: 'google',
          })
        }
        onSignOut={() => {
          if (!queryClient.isMutating({ mutationKey })) {
            signOut.mutate()
          }
        }}
        owner={owner}
      />
      <Outlet />
      {owner ? <SettingsDrawer email={owner.email} /> : null}
      <SiteFooter contactUrl={contactUrl} />
    </>
  )
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang='en' suppressHydrationWarning>
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: static theme bootstrap, no user input */}
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Toaster />
        <Scripts />
      </body>
    </html>
  )
}
