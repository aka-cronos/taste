import type { QueryClient } from '@tanstack/react-query'
import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, notFound } from '@tanstack/react-router'
import { z } from 'zod'
import { ItemPanelContent } from '@/components/gallery/item-panel-content'
import { NotFound } from '@/components/not-found'
import type { Owner } from '@/lib/auth/owner'
import { useOwner } from '@/lib/auth/use-owner'
import type { ItemView } from '@/lib/items/item-view'
import { itemLabel } from '@/lib/items/model'
import { itemShareMeta } from '@/lib/items/share'
import { loadedData } from '@/lib/loaded-data'
import { isOnScreen, itemQuery } from '@/lib/queries'
import { getRequestOrigin } from '@/lib/request-origin'

interface ItemPageData extends ItemView {
  /** The site's origin, for the absolute URLs in the share tags. */
  origin: string
}

async function loadItem({
  params,
  context,
}: {
  params: { id: string }
  context: { owner: Owner | null; queryClient: QueryClient }
}): Promise<ItemPageData> {
  const { queryClient } = context
  const options = itemQuery(params.id, context.owner?.email)
  // An item on screen refreshes by itself. Loading it here too would replace
  // the page, and any edits in its form, with an error when that fails.
  const view = isOnScreen(queryClient, options.queryKey)
    ? await queryClient.ensureQueryData(options)
    : await queryClient.fetchQuery(options)
  if (!view) {
    throw notFound()
  }
  return { ...view, origin: getRequestOrigin() }
}

/**
 * The page title, plus Open Graph and Twitter card tags for published items
 * so shared links preview well. Inbox items are private: no share tags.
 */
function itemHead(data: ItemPageData | undefined) {
  if (!data) {
    return { meta: [] }
  }
  return {
    meta: [
      { title: `${itemLabel(data.item)} · Taste` },
      ...(data.published ? itemShareMeta(data.item, data.origin) : []),
    ],
  }
}

export const Route = createFileRoute('/items/$id')({
  component: ItemPage,
  head: route => itemHead(loadedData(route)),
  loader: loadItem,
  notFoundComponent: () => <NotFound title='Item not found' />,
  // `?edit=true` opens the owner's edit form straight away.
  validateSearch: z
    .object({ edit: z.boolean().optional().catch(undefined) })
    .catch({})
    .transform(({ edit }) => (edit ? { edit } : {})),
})

function ItemPage() {
  const owner = useOwner()
  const { id } = Route.useParams()
  const { data } = useSuspenseQuery(itemQuery(id, owner?.email))
  const { edit } = Route.useSearch()
  const navigate = Route.useNavigate()
  if (!data) {
    throw notFound()
  }
  return (
    <ItemPanelContent
      onActed={action =>
        action === 'publish'
          ? undefined
          : navigate({ ignoreBlocker: true, to: '/' })
      }
      onEditingEnd={() =>
        edit
          ? navigate({ ignoreBlocker: true, replace: true, search: {} })
          : undefined
      }
      startEditing={edit}
      view={data}
    />
  )
}
