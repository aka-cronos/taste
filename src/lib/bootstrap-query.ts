import { queryOptions } from '@tanstack/react-query'
import { getBootstrap } from '@/lib/bootstrap'

/**
 * Who is signed in, and the header's counts. Kept apart from the other queries
 * because the query client reads it too, and they build on the query client.
 */
export const bootstrapQuery = () =>
  queryOptions({
    queryFn: ({ signal }) => getBootstrap({ signal }),
    queryKey: ['bootstrap'] as const,
  })
/** Carries the data's type to `getQueryData` and `setQueryData`. */
export const bootstrapKey = bootstrapQuery().queryKey
