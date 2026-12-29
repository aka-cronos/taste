import type { DataTag, MutationKey, QueryKey } from '@tanstack/react-query'
import {
  MutationCache,
  matchMutation,
  QueryCache,
  QueryClient,
} from '@tanstack/react-query'
import type { AnyRouter } from '@tanstack/react-router'
import { z } from 'zod'
import type { Owner } from '@/lib/auth/owner'
import { ownerSchema } from '@/lib/auth/owner'

export const navigationStaleTime = 30_000
export const bootstrapKey = ['bootstrap'] as const
export const signOutMutationKey = ['auth', 'sign-out'] as const

const signedInSchema = z.object({ owner: ownerSchema })

/**
 * The owner that bootstrap data names. Anything without a valid owner, such as
 * a proxy's page, means signed out.
 */
function ownerFromBootstrap(data: unknown): Owner | null {
  const result = signedInSchema.safeParse(data)
  return result.success ? result.data.owner : null
}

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
        | {
            contactUrl: string | null
            inboxCount: number
            inboxMemoryCount: number
            owner: Owner | null
          }
        | undefined,
    ) =>
      owner && previous?.owner?.email === owner.email
        ? previous
        : {
            contactUrl: previous?.contactUrl ?? null,
            inboxCount: 0,
            inboxMemoryCount: 0,
            owner,
          },
  )
  router?.clearCache()
  // `sync` waits for the loaders too: a navigation before they finish would
  // cancel them and keep showing the previous owner's data.
  return router?.invalidate({ sync: true }).catch(() => undefined)
}

/** Mutations the server has answered, whose refresh may still be running. */
const answered = new WeakSet<object>()

/**
 * Whether the server still has to answer a mutation under `mutationKey`.
 * `isMutating` also counts the refresh that follows, when the change is
 * already stored and there is nothing left to protect.
 */
export function isRequestPending(
  client: QueryClient,
  mutationKey: MutationKey,
) {
  return client
    .getMutationCache()
    .findAll({ mutationKey, status: 'pending' })
    .some(mutation => !answered.has(mutation))
}

/**
 * Puts a change the server has stored into the loaded data that shows it. Call
 * it inside `mutationFn`: the refresh in `MutationCache.onSuccess` comes after
 * that, and can fail. Data that is not loaded, or that sign-out removed
 * meanwhile, stays out.
 */
export async function storeChange<T>(
  client: QueryClient,
  { queryKey }: { queryKey: DataTag<QueryKey, T, Error> },
  change: (loaded: T) => T,
) {
  // A refresh from before the change would overwrite it with older data.
  await client.cancelQueries({ exact: true, queryKey })
  client.setQueryData<T>(queryKey, loaded =>
    loaded === undefined ? undefined : change(loaded),
  )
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
        answered.add(mutation)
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
    const currentOwner = ownerFromBootstrap(event.query.state.data)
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
