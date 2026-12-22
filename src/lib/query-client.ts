import {
  MutationCache,
  matchMutation,
  QueryCache,
  QueryClient,
} from '@tanstack/react-query'
import type { AnyRouter } from '@tanstack/react-router'
import type { Owner } from '@/lib/auth/owner'

export const navigationStaleTime = 30_000
export const bootstrapKey = ['bootstrap'] as const
export const signOutMutationKey = ['auth', 'sign-out'] as const

type SessionRouter = Pick<AnyRouter, 'clearCache' | 'invalidate'>

function isOwner(value: unknown): value is Owner {
  return (
    typeof value === 'object' &&
    value !== null &&
    'email' in value &&
    typeof value.email === 'string' &&
    'image' in value &&
    (value.image === null || typeof value.image === 'string') &&
    'name' in value &&
    typeof value.name === 'string'
  )
}

/** Whether cached data says who is signed in, as the bootstrap data does. */
function hasOwner(data: unknown): data is { owner: Owner | null } {
  return (
    typeof data === 'object' &&
    data !== null &&
    'owner' in data &&
    (data.owner === null || isOwner(data.owner))
  )
}

export function endSession(
  client: QueryClient,
  router?: SessionRouter,
  owner: Owner | null = null,
) {
  client.cancelQueries({ queryKey: bootstrapKey })
  const filters = {
    predicate: (query: { queryKey: readonly unknown[] }) =>
      query.queryKey[0] === 'owner' && query.queryKey[1] !== owner?.email,
  }
  client.cancelQueries(filters)
  client.removeQueries(filters)
  client.setQueryData(
    bootstrapKey,
    (
      previous:
        | { contactUrl: string | null; inboxCount: number; owner: Owner | null }
        | undefined,
    ) =>
      owner && previous?.owner?.email === owner.email
        ? previous
        : { contactUrl: previous?.contactUrl ?? null, inboxCount: 0, owner },
  )
  router?.clearCache()
  return router?.invalidate().catch(() => undefined)
}

export function createQueryClient(getRouter?: () => SessionRouter) {
  let client: QueryClient
  let previousOwner: string | null | undefined
  const onError = (error: Error) => {
    if ('status' in error && error.status === 401) {
      endSession(client, getRouter?.())
    }
  }
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: navigationStaleTime },
    },
    mutationCache: new MutationCache({
      onError,
      onSuccess: async (data, _variables, _onMutateResult, mutation) => {
        if (data && typeof data === 'object' && 'fieldErrors' in data) {
          return
        }
        if (
          matchMutation(
            { mutationKey: signOutMutationKey, exact: true },
            mutation,
          )
        ) {
          await endSession(client, getRouter?.())
          await client.invalidateQueries()
          return
        }
        await client.cancelQueries()
        await client.invalidateQueries()
        await getRouter?.()
          .invalidate()
          .catch(() => undefined)
      },
    }),
    queryCache: new QueryCache({ onError }),
  })
  client.getQueryCache().subscribe(event => {
    if (
      event.type !== 'updated' ||
      event.action.type !== 'success' ||
      event.query.queryKey[0] !== 'bootstrap'
    ) {
      return
    }
    const { data } = event.query.state
    if (!hasOwner(data)) {
      return
    }
    const currentOwner = data.owner
    const owner = currentOwner?.email ?? null
    const changed = previousOwner !== undefined && previousOwner !== owner
    previousOwner = owner
    if (event.action.manual) {
      return
    }
    const hasOtherOwner = client
      .getQueryCache()
      .findAll()
      .some(
        entry => entry.queryKey[0] === 'owner' && entry.queryKey[1] !== owner,
      )
    if (hasOtherOwner || changed) {
      endSession(client, getRouter?.(), currentOwner)
    }
  })
  return client
}
