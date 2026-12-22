/**
 * A route's loader data for its `head()`, only while the route is showing it.
 * When a reload ends in not-found or an error, the router still passes the
 * data from the last successful load; after a sign-out that data is private.
 */
export function loadedData<Data>({
  loaderData,
  match,
}: {
  loaderData?: Data
  match: { status: string }
}): Data | undefined {
  return match.status === 'success' ? loaderData : undefined
}
