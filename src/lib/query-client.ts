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
    const data: { owner?: Owner | null } | null | undefined =
      event.query.state.data
    // Data that names no owner, such as a proxy's page, means signed out.
    const currentOwner = data?.owner?.email ? data.owner : null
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
