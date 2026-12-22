import type { QueryClient } from '@tanstack/react-query'
import {
  CancelledError,
  infiniteQueryOptions,
  queryOptions,
} from '@tanstack/react-query'
import { getBootstrap } from '@/lib/bootstrap'
import type { CollectionSort } from '@/lib/collections/model'
import type { GalleryPage } from '@/lib/items/model'
import { normalizeGalleryFilters } from '@/lib/items/search'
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

export const galleryQuery = (input: unknown) => {
  const filters = normalizeGalleryFilters(input)
  return infiniteQueryOptions({
    ...byCursor,
    queryFn: async ({ pageParam, signal }) =>
      (await import('@/lib/items/server')).listGallery({
        data: { ...filters, ...(pageParam ? { cursor: pageParam } : {}) },
        signal,
      }),
    queryKey: ['public', 'gallery', filters] as const,
  })
}
export const tagsQuery = () =>
  queryOptions({
    queryFn: async ({ signal }) =>
      (await import('@/lib/items/server')).listGalleryTags({ signal }),
    queryKey: ['public', 'tags'],
  })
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
    queryKey: [
      'owner',
      email,
      'collection-items',
      id,
      { ...filters, sort },
    ] as const,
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
