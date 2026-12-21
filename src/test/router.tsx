import type { AnyRouter } from '@tanstack/react-router'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { act, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { prerender } from 'react-dom/static'
import { bootstrapKey, createQueryClient } from '@/lib/query-client'

// jsdom has no scrolling; the router scrolls to the top on every load.
window.scrollTo = () => undefined

function createTestRouter(ui: ReactNode) {
  const queryClient = createQueryClient()
  queryClient.setQueryData(bootstrapKey, {
    contactUrl: null,
    inboxCount: 0,
    owner: null,
  })
  const rootRoute = createRootRoute()
  const routeTree = rootRoute.addChildren([
    createRoute({
      component: () => ui,
      getParentRoute: () => rootRoute,
      path: '/',
    }),
    createRoute({ getParentRoute: () => rootRoute, path: '/items/$id' }),
    createRoute({ getParentRoute: () => rootRoute, path: '/collections' }),
    createRoute({ getParentRoute: () => rootRoute, path: '/inbox' }),
    createRoute({ getParentRoute: () => rootRoute, path: '/inbox/discarded' }),
  ])
  const router = createRouter({
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: ['/'] }),
    routeTree,
  })
  setupRouterSsrQueryIntegration({ queryClient, router })
  return router
}

/**
 * Renders UI that uses router links, inside a minimal router with the routes
 * those links point at.
 */
export async function renderWithRouter(ui: ReactNode) {
  const router = createTestRouter(ui)
  await act(() => router.load())
  return render(<RouterProvider router={router as never} />)
}

/** Hydrates `ui` inside the minimal router; see `hydrateRouter`. */
export function hydrateWithRouter(
  ui: ReactNode,
  beforeHydrate?: (container: HTMLElement) => void,
) {
  return hydrateRouter(() => createTestRouter(ui), beforeHydrate)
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
  const { prelude } = await prerender(<RouterProvider router={server} />)
  const container = document.createElement('div')
  container.innerHTML = await new Response(prelude).text()
  document.body.appendChild(container)
  beforeHydrate(container)

  const client = createPageRouter()
  await client.load()
  const errors: unknown[] = []
  await act(() => {
    hydrateRoot(container, <RouterProvider router={client} />, {
      onRecoverableError: error => errors.push(error),
    })
  })
  return { container, errors }
}
