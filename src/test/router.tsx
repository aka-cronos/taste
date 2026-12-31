import type { QueryClient } from '@tanstack/react-query'
import type {
  AnyRoute,
  AnyRouter,
  RouteComponent,
  RouterHistory,
} from '@tanstack/react-router'
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { act, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, vi } from 'vitest'
import { getBootstrap } from '@/lib/bootstrap'
import { bootstrapKey } from '@/lib/bootstrap-query'
import { createQueryClient } from '@/lib/query-client'

const hydratedRoots: { container: HTMLElement; root: Root }[] = []

afterEach(() => {
  while (hydratedRoots.length > 0) {
    const entry = hydratedRoots.pop()
    if (entry) {
      act(() => entry.root.unmount())
      entry.container.remove()
    }
  }
})

type Bootstrap = Awaited<ReturnType<typeof getBootstrap>>

const EMPTY_BOOTSTRAP: Bootstrap = {
  contactUrl: null,
  inboxCount: 0,
  inboxMemoryCount: 0,
  owner: null,
}

/** Sets what the root route loads: who is signed in, and the inbox count. */
export function stubBootstrap(data: Partial<Bootstrap>) {
  vi.mocked(getBootstrap).mockResolvedValue({ ...EMPTY_BOOTSTRAP, ...data })
}

type RouteOptions = Pick<
  AnyRoute['options'],
  'beforeLoad' | 'component' | 'head' | 'loader' | 'validateSearch'
>

interface AppRoutes {
  /** Where the router starts; by default, in memory at `url`. */
  history?: RouterHistory
  /** The root route's options, such as those of `@/routes/__root`. */
  root?: RouteOptions
  /** Each path's route: a file's `Route.options`, or `{}` for a link target. */
  routes: Record<string, RouteOptions>
  url?: string
}

/** A router over `routes`, with its own query cache, set up as the app's is. */
export function createAppRouter({
  history,
  root,
  routes,
  url = '/',
}: AppRoutes) {
  const queryClient = createQueryClient(() => router)
  const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    ...root,
  })
  const router = createRouter({
    context: { queryClient },
    history: history ?? createMemoryHistory({ initialEntries: [url] }),
    routeTree: rootRoute.addChildren(
      Object.entries(routes).map(([path, options]) =>
        createRoute({ ...options, getParentRoute: () => rootRoute, path }),
      ),
    ),
  })
  setupRouterSsrQueryIntegration({ queryClient, router })
  return router
}

/** Opens `url` in a router over `routes` and renders its page. */
export async function renderAppRoute(app: AppRoutes) {
  const router = createAppRouter(app)
  const view = await renderRouter(router)
  return { router, view }
}

type QuerySeed = (queryClient: QueryClient) => Promise<unknown>

function createTestRouter(ui: ReactNode, seed?: QuerySeed) {
  const router = createAppRouter({
    routes: {
      '/': {
        component: () => ui,
        loader: () => seed?.(router.options.context.queryClient),
      },
      '/collections': {},
      '/inbox': {},
      '/inbox/discarded': {},
      '/inbox/memories': {},
      '/items/$id': {},
      '/memories': {},
    },
  })
  router.options.context.queryClient.setQueryData(bootstrapKey, EMPTY_BOOTSTRAP)
  return router
}

/**
 * Renders UI that uses router links, inside a minimal router with the routes
 * those links point at. Pass `seed` to populate `queryClient` during the route
 * loader before the first render (avoiding React 19's 300 ms Suspense delay).
 */
export async function renderWithRouter(ui: ReactNode, seed?: QuerySeed) {
  return await renderRouter(createTestRouter(ui, seed))
}

/** Loads a router and renders its page. */
export async function renderRouter(router: AnyRouter) {
  await act(() => router.load())
  return render(<RouterProvider router={router} />)
}

/** The component a route renders; throws when it has none. */
export function componentOf(route: {
  options: { component?: RouteComponent }
}) {
  const { component } = route.options
  if (!component) {
    throw new Error('The route has no component.')
  }
  return component
}

/** Hydrates `ui` inside the minimal router; see `hydrateRouter`. */
export function hydrateWithRouter(
  ui: ReactNode,
  beforeHydrate?: (container: HTMLElement) => void,
  seed?: QuerySeed,
) {
  return hydrateRouter(() => createTestRouter(ui, seed), beforeHydrate)
}

/**
 * Renders a router to HTML as the server does, once its data has loaded, then
 * calls `beforeHydrate` with the server markup and hydrates it in the
 * browser. Each side has its own router and query cache, like a page load.
 * Resolves with the container and the errors React recovered from, such as
 * hydration mismatches.
 */
export async function hydrateRouter(
  createPageRouter: () => AnyRouter,
  beforeHydrate: (container: HTMLElement) => void = () => undefined,
) {
  const server = createPageRouter()
  await server.load()
  const container = document.createElement('div')
  container.innerHTML = renderToString(<RouterProvider router={server} />)
  document.body.appendChild(container)
  beforeHydrate(container)

  const client = createPageRouter()
  await client.load()
  const errors: unknown[] = []
  let root!: Root
  await act(() => {
    root = hydrateRoot(container, <RouterProvider router={client} />, {
      onRecoverableError: error => errors.push(error),
    })
  })
  hydratedRoots.push({ container, root })
  return { container, errors }
}
