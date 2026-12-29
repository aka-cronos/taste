import type { RouterHistory } from '@tanstack/react-router'
import { act, screen, waitFor } from '@testing-library/react'
import { expect, vi } from 'vitest'
import type { Owner } from '@/lib/auth/owner'
import { getItemCollections } from '@/lib/collections/server'
import { itemIdSchema } from '@/lib/items/edit-input'
import { getOwnerItem, getOwnerTags } from '@/lib/items/manage-server'
import type { GalleryItem } from '@/lib/items/model'
import {
  getGalleryItem,
  listGallery,
  listGalleryTags,
} from '@/lib/items/server'
import { Route as RootRoute } from '@/routes/__root'
import { Route as GalleryRoute } from '@/routes/index'
import { Route as ItemRoute } from '@/routes/items/$id'
import { ownerItemFor } from '@/test/owner-item'
import { renderAppRoute, stubBootstrap } from '@/test/router'

/**
 * The gallery with its item drawer and the full item page, over mocked server
 * functions. The test file mocks the server modules itself, and calls
 * `resetItemApp` before each test.
 */

export const owner: Owner = {
  email: 'owner@example.com',
  image: null,
  name: 'Owner',
}
/** The stored items by id. */
export const items: Record<string, GalleryItem> = {}
/** Ids of items in the owner's inbox; the rest are published. */
export const inbox = new Set<string>()

export function note(id: string, title: string): GalleryItem {
  return {
    credit: null,
    description: `${title} description`,
    id,
    image: null,
    media: [],
    note: `${title} note`,
    publishedAt: 1,
    sourceUrl: null,
    tags: [],
    title,
    type: 'note',
  }
}

export function itemFor(options: { data?: unknown } | undefined) {
  return items[itemIdSchema.parse(options?.data).id]
}

/** Stores two published notes, "Alpha" and "Beta", and answers from them. */
export function resetItemApp() {
  vi.resetAllMocks()
  for (const id of Object.keys(items)) {
    delete items[id]
  }
  Object.assign(items, { a: note('a', 'Alpha'), b: note('b', 'Beta') })
  inbox.clear()
  vi.mocked(listGallery).mockImplementation(() =>
    Promise.resolve({ items: Object.values(items), nextCursor: null }),
  )
  vi.mocked(listGalleryTags).mockResolvedValue([])
  vi.mocked(getGalleryItem).mockImplementation(options =>
    Promise.resolve(itemFor(options) ?? null),
  )
  vi.mocked(getOwnerTags).mockResolvedValue([])
  vi.mocked(getItemCollections).mockResolvedValue([])
  vi.mocked(getOwnerItem).mockImplementation(options => {
    const item = itemFor(options)
    return Promise.resolve(
      item
        ? ownerItemFor(item, {
            status: inbox.has(item.id) ? 'inbox' : 'published',
          })
        : null,
    )
  })
}

export function openApp({
  history,
  signedIn = false,
  url = '/',
}: {
  history?: RouterHistory
  signedIn?: boolean
  url?: string
}) {
  stubBootstrap({ owner: signedIn ? owner : null })
  return renderAppRoute({
    history,
    root: {
      beforeLoad: RootRoute.options.beforeLoad,
      component: RootRoute.options.component,
    },
    routes: { '/': GalleryRoute.options, '/items/$id': ItemRoute.options },
    url,
  })
}

export type AppRouter = Awaited<ReturnType<typeof openApp>>['router']

export async function navigatePanel(
  router: AppRouter,
  search: { add: true } | { item: string },
) {
  await act(() => {
    router.navigate({
      mask: {
        to: 'item' in search ? `/items/${search.item}` : '/',
        unmaskOnReload: true,
      },
      search,
      to: '/',
    })
  })
}

export function drawer(name: string) {
  return screen.findByRole('dialog', { name })
}

export async function waitForNoDrawer() {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}
