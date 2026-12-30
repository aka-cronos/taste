import { act, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getCollection,
  getCollections,
  listCollectionItems,
} from '@/lib/collections/server'
import { getDiscarded, getInbox } from '@/lib/items/inbox-server'
import { getOwnerItem } from '@/lib/items/manage-server'
import { getAgents } from '@/lib/mcp/agents-server'
import { listMemories, listMemoryEvidence } from '@/lib/memories/server'
import { Route as RootRoute } from '@/routes/__root'
import { Route as CollectionRoute } from '@/routes/collections/$id'
import { Route as CollectionsRoute } from '@/routes/collections/index'
import { Route as InboxRoute } from '@/routes/inbox'
import { Route as DiscardedRoute } from '@/routes/inbox_.discarded'
import { Route as PendingMemoriesRoute } from '@/routes/inbox_.memories'
import { Route as MemoriesRoute } from '@/routes/memories'
import { Route as SettingsRoute } from '@/routes/settings'
import { createAppRouter, renderRouter, stubBootstrap } from '@/test/router'

vi.mock('@/lib/collections/server', () => ({
  getCollection: vi.fn(),
  getCollections: vi.fn(),
  listCollectionItems: vi.fn(),
}))
vi.mock('@/lib/items/inbox-server', () => ({
  deleteInbox: vi.fn(),
  discardInbox: vi.fn(),
  getDiscarded: vi.fn(),
  getInbox: vi.fn(),
  publishInbox: vi.fn(),
}))
vi.mock('@/lib/items/manage-server', () => ({ getOwnerItem: vi.fn() }))
vi.mock('@/lib/items/server', () => ({ getGalleryItem: vi.fn() }))
vi.mock('@/lib/memories/server', () => ({
  deleteMemories: vi.fn(),
  discardMemories: vi.fn(),
  listMemories: vi.fn(),
  listMemoryEvidence: vi.fn(),
  publishMemories: vi.fn(),
}))

const privateRequests = [
  getAgents,
  getCollection,
  getCollections,
  getDiscarded,
  getInbox,
  getOwnerItem,
  listCollectionItems,
  listMemories,
  listMemoryEvidence,
]

const routes = {
  '/collections': CollectionsRoute.options,
  '/collections/$id': CollectionRoute.options,
  '/inbox': InboxRoute.options,
  '/inbox/discarded': DiscardedRoute.options,
  '/inbox/memories': PendingMemoriesRoute.options,
  '/memories': MemoriesRoute.options,
  '/settings': SettingsRoute.options,
}

/** Each private page, and the first request its loader makes for the owner. */
const pages = [
  ['/collections', getCollections],
  ['/collections/studio', getCollection],
  ['/inbox', getInbox],
  ['/inbox/discarded', getDiscarded],
  ['/inbox/memories', listMemories],
  ['/memories', listMemories],
  ['/settings', getAgents],
] as const

function createSiteRouter(url: string) {
  return createAppRouter({
    root: { beforeLoad: RootRoute.options.beforeLoad },
    routes: { '/': {}, '/items/$id': {}, ...routes },
    url,
  })
}

const requestsMade = () =>
  privateRequests.filter(request => vi.mocked(request).mock.calls.length > 0)

beforeEach(() => {
  for (const request of privateRequests) {
    vi.mocked(request).mockReset()
  }
})

describe.each(pages)('%s', (path, firstRequest) => {
  // An item in the URL has its own request, which the guard must stop too.
  const url = `${path}?item=poster`

  it('asks the server for nothing when a visitor loads it', async () => {
    await renderRouter(createSiteRouter(url))
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeTruthy()
    expect(requestsMade()).toEqual([])
  })

  it('asks the server for nothing when a visitor points at a link to it', async () => {
    const router = createSiteRouter('/')
    await renderRouter(router)
    await act(() => router.preloadRoute({ href: url, to: url }))
    expect(router.state.location.pathname).toBe('/')
    expect(requestsMade()).toEqual([])
  })

  it('loads its data when the owner points at a link to it', async () => {
    stubBootstrap({
      owner: { email: 'owner@example.com', image: null, name: 'Owner' },
    })
    const router = createSiteRouter('/')
    await renderRouter(router)
    await act(() => router.preloadRoute({ href: path, to: path }))
    expect(firstRequest).toHaveBeenCalled()
  })
})
