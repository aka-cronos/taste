import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query'
import {
  CancelledError,
  infiniteQueryOptions,
  queryOptions,
} from '@tanstack/react-query'
import { getBootstrap } from '@/lib/bootstrap'
import type { CollectionSort } from '@/lib/collections/model'
import type { GalleryItem, GalleryPage, ItemStatus } from '@/lib/items/model'
import { normalizeGalleryFilters } from '@/lib/items/search'
import type { MemoryView } from '@/lib/memories/model'
import { bootstrapKey } from '@/lib/query-client'

async function ownerRequest<T>(
  client: QueryClient,
  email: string,
  request: () => Promise<T>,
): Promise<T> {
  const check = () => {
    const bootstrap = client.getQueryData<{ owner: { email: string } | null }>(
      bootstrapKey,
    )
    if (bootstrap?.owner?.email !== email) {
      throw new CancelledError({ silent: true })
    }
  }
  check()
  const result = await request()
  check()
  return result
}

export const bootstrapQuery = () =>
  queryOptions({
    queryFn: ({ signal }) => getBootstrap({ signal }),
    queryKey: bootstrapKey,
  })

/** How infinite queries page through items: no cursor asks for the first page. */
const byCursor: {
  getNextPageParam: (page: GalleryPage) => string | undefined
  initialPageParam: string | undefined
} = {
  getNextPageParam: page => page.nextCursor ?? undefined,
  initialPageParam: undefined,
}

/** What the keys of the queries that list items as cards start with. */
const galleryKey = ['public', 'gallery'] as const
const collectionItemsKey = (email: string) =>
  ['owner', email, 'collection-items'] as const

/**
 * Whether the page on screen already shows a query. Then opening or closing a
 * panel over it is no reason to load it again: writes and coming back to the
 * tab refresh what is on screen by themselves.
 */
export function isOnScreen(client: QueryClient, queryKey: QueryKey) {
  return Boolean(client.getQueryCache().find({ queryKey, type: 'active' }))
}

/**
 * An item as its card or inbox row on screen has it, to show until the full
 * item loads. Lists out of sight don't count: they can be old, and still have
 * as published an item that went back to the inbox.
 */
export function itemOnScreen(
  client: QueryClient,
  id: string,
  email: string | undefined,
): GalleryItem | undefined {
  const keys = email ? [galleryKey, collectionItemsKey(email)] : [galleryKey]
  const listed = keys
    .flatMap(queryKey =>
      client.getQueriesData<InfiniteData<GalleryPage>>({
        queryKey,
        type: 'active',
      }),
    )
    .flatMap(([, list]) => list?.pages ?? [])
    .flatMap(page => page.items)
  return [...inboxOnScreen(client, email), ...listed].find(
    item => item.id === id,
  )
}

/** The items of the inbox while the page on screen shows it. */
function inboxOnScreen(client: QueryClient, email: string | undefined) {
  if (!email) {
    return []
  }
  const { queryKey } = inboxQuery(email)
  return isOnScreen(client, queryKey)
    ? (client.getQueryData(queryKey)?.items ?? [])
    : []
}

export const galleryQuery = (input: unknown) => {
  const filters = normalizeGalleryFilters(input)
  return infiniteQueryOptions({
    ...byCursor,
    queryFn: async ({ pageParam, signal }) =>
      (await import('@/lib/items/server')).listGallery({
        data: { ...filters, ...(pageParam ? { cursor: pageParam } : {}) },
        signal,
      }),
    queryKey: [...galleryKey, filters] as const,
  })
}
export const tagsQuery = () =>
  queryOptions({
    queryFn: async ({ signal }) =>
      (await import('@/lib/items/server')).listGalleryTags({ signal }),
    queryKey: ['public', 'tags'],
  })
// `LazyItemDrawer` loads what this and `itemCollectionsQuery` import ahead of
// the first tap: change both together.
export const itemQuery = (id: string, email: string | undefined) =>
  queryOptions({
    queryFn: ({ signal, client }) => {
      const request = async () =>
        (await import('@/lib/items/item-view')).loadItemView(
          id,
          Boolean(email),
          signal,
        )
      return email ? ownerRequest(client, email, request) : request()
    },
    queryKey: email ? ['owner', email, 'item', id] : ['public', 'item', id],
  })
export const inboxQuery = (email: string) =>
  queryOptions({
    queryFn: ({ signal, client }) =>
      ownerRequest(client, email, async () =>
        (await import('@/lib/items/inbox-server')).getInbox({ signal }),
      ),
    queryKey: ['owner', email, 'inbox'],
  })
export const discardedQuery = (email: string) =>
  queryOptions({
    queryFn: ({ signal, client }) =>
      ownerRequest(client, email, async () =>
        (await import('@/lib/items/inbox-server')).getDiscarded({ signal }),
      ),
    queryKey: ['owner', email, 'discarded'],
  })
/** Every tag in use, for the owner's add form and editor. */
export const ownerTagsQuery = (email: string) =>
  queryOptions({
    queryFn: ({ signal, client }) =>
      ownerRequest(client, email, async () =>
        (await import('@/lib/items/manage-server')).getOwnerTags({ signal }),
      ),
    queryKey: ['owner', email, 'tags'],
  })
export const collectionsQuery = (email: string) =>
  queryOptions({
    queryFn: ({ signal, client }) =>
      ownerRequest(client, email, async () =>
        (await import('@/lib/collections/server')).getCollections({ signal }),
      ),
    queryKey: ['owner', email, 'collections'],
  })
/** A collection, or null when it does not exist. */
export const collectionQuery = (email: string, id: string) =>
  queryOptions({
    queryFn: ({ signal, client }) =>
      ownerRequest(client, email, async () =>
        (await import('@/lib/collections/server')).getCollection({
          data: { id },
          signal,
        }),
      ),
    queryKey: ['owner', email, 'collection', id],
  })
/** A collection's items, a page at a time, as `GalleryGrid` shows them. */
export const collectionItemsQuery = (
  email: string,
  id: string,
  input: unknown,
  sort?: CollectionSort,
) => {
  const filters = normalizeGalleryFilters(input)
  return infiniteQueryOptions({
    ...byCursor,
    queryFn: ({ client, pageParam, signal }): Promise<GalleryPage> =>
      ownerRequest(client, email, async () =>
        (await import('@/lib/collections/server')).listCollectionItems({
          data: { ...filters, cursor: pageParam, id, sort },
          signal,
        }),
      ),
    queryKey: [...collectionItemsKey(email), id, { ...filters, sort }] as const,
  })
}
/** Every collection and whether an item is in it. */
export const itemCollectionsQuery = (email: string, itemId: string) =>
  queryOptions({
    queryFn: ({ signal, client }) =>
      ownerRequest(client, email, async () =>
        (await import('@/lib/collections/server')).getItemCollections({
          data: { id: itemId },
          signal,
        }),
      ),
    queryKey: ['owner', email, 'item-collections', itemId],
  })
/**
 * Every memory with a status, newest first, with its evidence. An item deleted
 * between the two reads is left out, as it is from the stored evidence.
 */
export const memoriesQuery = (email: string, status: ItemStatus) =>
  queryOptions({
    queryFn: ({ signal, client }): Promise<MemoryView[]> =>
      ownerRequest(client, email, async () => {
        const { listMemories, listMemoryEvidence } = await import(
          '@/lib/memories/server'
        )
        const input = { data: { status }, signal }
        const [memories, items] = await Promise.all([
          listMemories(input),
          listMemoryEvidence(input),
        ])
        const byId = new Map(items.map(item => [item.id, item]))
        return memories.map(memory => ({
          ...memory,
          evidence: memory.evidence.flatMap(id => byId.get(id) ?? []),
        }))
      }),
    queryKey: ['owner', email, 'memories', status],
  })
/** The agents connected over MCP, reread whenever they come into view. */
export const agentsQuery = (email: string) =>
  queryOptions({
    queryFn: ({ signal, client }) =>
      ownerRequest(client, email, async () =>
        (await import('@/lib/mcp/agents-server')).getAgents({ signal }),
      ),
    queryKey: ['owner', email, 'agents'],
    // Agents change outside this page, so a cached list is never fresh.
    staleTime: 0,
  })
