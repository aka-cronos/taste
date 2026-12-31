import geistLatin from '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url'
import type { QueryClient } from '@tanstack/react-query'
import { useIsMutating, useSuspenseQuery } from '@tanstack/react-query'
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  redirect,
  Scripts,
  useLocation,
} from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { itemPanelSearchSchema } from '@/components/gallery/item-panel'
import { lazyPanel } from '@/components/lazy-panel'
import { LazyToaster } from '@/components/lazy-toaster'
import { ReloadNotices } from '@/components/reload-notice'
import {
  isSettingsOpen,
  settingsClosed,
  settingsSearchSchema,
  useSettingsPanel,
} from '@/components/settings/settings-panel'
import { SiteFooter } from '@/components/site-footer'
import { SiteHeader } from '@/components/site-header'
import { NOT_AUTHORIZED, NOT_AUTHORIZED_MESSAGE } from '@/lib/auth/owner'
import { bootstrapQuery } from '@/lib/bootstrap-query'
import { itemOnScreen } from '@/lib/queries'
import { signOutMutationKey } from '@/lib/query-client'
import { themeInitScript } from '@/lib/theme'
import appCss from '@/styles.css?url'

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()(
  {
    beforeLoad: async ({ context: { queryClient }, location }) => {
      const known = await queryClient.ensureQueryData(bootstrapQuery())
      const { item } = itemPanelSearchSchema.parse(location.search)
      const checked = queryClient.query(bootstrapQuery())
      // Only the owner has Settings. A cached visitor may have signed in since,
      // so closing it waits for the check.
      const settingsOpen = isSettingsOpen(location.search)
      if (
        item &&
        (known.owner || !settingsOpen) &&
        itemOnScreen(queryClient, item, known.owner?.email)
      ) {
        // The item opens at once, over a page this session already shows. If
        // the check finds another session, that reruns the routes; if it
        // fails, the next navigation repeats it.
        checked.catch(() => undefined)
        return known
      }
      const session = await checked
      if (!session.owner && settingsOpen) {
        // However the session ended, its Settings URL goes with it.
        throw redirect({ ...settingsClosed, replace: true })
      }
      return session
    },
    component: RootLayout,
    head: () => ({
      links: [
        {
          as: 'font',
          // Fonts load without credentials; a preload that differs is wasted.
          crossOrigin: 'anonymous',
          href: geistLatin,
          rel: 'preload',
          type: 'font/woff2',
        },
        { href: appCss, rel: 'stylesheet' },
      ],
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

const LazySettingsDrawer = lazyPanel(
  async () =>
    (await import('@/components/settings/settings-drawer')).SettingsDrawer,
)

/** Only the owner signs in, so the auth client loads when they ask to. */
async function signIn() {
  const { authClient } = await import('@/lib/auth/client')
  return authClient.signIn.social({
    callbackURL: '/',
    errorCallbackURL: '/',
    provider: 'google',
  })
}

function RootLayout() {
  const isSigningOut = useIsMutating({ mutationKey: signOutMutationKey }) > 0
  const {
    data: { owner, inboxCount, contactUrl },
  } = useSuspenseQuery(bootstrapQuery())
  const { open: settingsOpen } = useSettingsPanel()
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
        isSigningOut={isSigningOut}
        onSignIn={signIn}
        owner={owner}
      />
      <Outlet />
      {owner ? <LazySettingsDrawer needed={settingsOpen} /> : null}
      <SiteFooter contactUrl={contactUrl} />
      <LazyToaster signedIn={owner !== null} />
      <ReloadNotices />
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
        <Scripts />
      </body>
    </html>
  )
}
