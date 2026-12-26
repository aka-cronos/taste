import type { QueryClient } from '@tanstack/react-query'
import type { ParsedLocation } from '@tanstack/react-router'
import { useHydrated, useNavigate, useSearch } from '@tanstack/react-router'
import { z } from 'zod'
import type { Owner } from '@/lib/auth/owner'
import { itemOnScreen, itemQuery } from '@/lib/queries'

/**
 * The search params of the Item panel: the drawer that shows an item, or the
 * add form, over the route that hosts it. Hosts merge it into their schema.
 */
export const itemPanelSearchSchema = z
  .object({
    // The add form is open.
    add: z.boolean().optional().catch(undefined),
    // The id of the open item.
    item: z.string().trim().optional().catch(undefined),
  })
  .catch({})
  .transform(({ add, item }) => ({
    ...(add ? { add } : {}),
    ...(item ? { item } : {}),
  }))

export type ItemPanelSearch = z.output<typeof itemPanelSearchSchema>

/**
 * Where an open panel lives: the current route, with the panel added to the
 * host's own search params. Reloading unmasks it, so an item's URL then opens its full page.
 */
function panelLocation(panel: ItemPanelSearch) {
  return {
    resetScroll: false,
    search: ({ add: _add, item: _item, ...host }: ItemPanelSearch) => ({
      ...host,
      ...panel,
    }),
    to: '.',
  } as const
}

/**
 * Link or navigation options that open an item over the current route, with
 * the item page's URL in the address bar.
 */
export function itemPanelLink(id: string) {
  return {
    ...panelLocation({ item: id }),
    mask: { params: { id }, to: '/items/$id', unmaskOnReload: true },
  } as const
}

/**
 * `itemPanelLink` for links the server renders outside the gallery. The browser
 * follows a click before hydration, and only the unmasked URL opens the drawer.
 */
export function useItemPanelLink() {
  const hydrated = useHydrated()
  return (id: string) => {
    const { mask, ...link } = itemPanelLink(id)
    return { ...link, mask: hydrated ? mask : undefined }
  }
}

/** How to leave an item that was just acted on, for `openItem` and `close`. */
export const LEAVE_ACTED_ITEM = {
  // The write is done: there is nothing left to keep.
  ignoreBlocker: true,
  // Back skips an item that is no longer there.
  replace: true,
} as const

interface PanelNavigation {
  ignoreBlocker?: boolean
  replace?: boolean
}

/** What the panel shows on the current route, and how to change it. */
export function useItemPanel() {
  // Outside a route's own schema the router also hands out unvalidated params.
  const { add, item } = itemPanelSearchSchema.parse(
    useSearch({ strict: false }),
  )
  const navigate = useNavigate()
  return {
    add: Boolean(add),
    close: (options?: PanelNavigation) =>
      navigate({ ...panelLocation({}), ...options }),
    item,
    openAdd: () =>
      navigate({
        ...panelLocation({ add: true }),
        // The address bar keeps showing the host.
        mask: { ...panelLocation({}), unmaskOnReload: true },
      }),
    openItem: (id: string, options?: PanelNavigation) =>
      navigate({ ...itemPanelLink(id), ...options }),
  }
}

/**
 * Identifies the page and panel a location shows. Other search params, such
 * as gallery filters, can change without leaving it.
 */
export function panelIdentity({ pathname, search }: ParsedLocation) {
  const { add, item } = itemPanelSearchSchema.parse(search)
  return JSON.stringify([pathname, item ?? null, add ?? null])
}

/**
 * Loads the open item, if any, before its host renders. An item whose card is
 * on screen opens at once from what the card has, so nothing waits for it.
 */
export async function prefetchPanelItem(
  context: { owner: Owner | null; queryClient: QueryClient },
  id: string | undefined,
) {
  if (!id) {
    return
  }
  const { owner, queryClient } = context
  // The drawer reports a failed load itself; the host still renders.
  const loaded = queryClient
    .ensureQueryData({
      ...itemQuery(id, owner?.email),
      revalidateIfStale: true,
    })
    .catch(() => undefined)
  if (!itemOnScreen(queryClient, id, owner?.email)) {
    await loaded
  }
}
