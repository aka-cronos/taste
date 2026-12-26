import type {
  InfiniteData,
  QueryKey,
  UseSuspenseInfiniteQueryOptions,
} from '@tanstack/react-query'
import { useSuspenseInfiniteQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { ItemCard } from '@/components/gallery/item-card'
import { Button } from '@/components/ui/button'
import { useMediaQuery } from '@/hooks/use-media-query'
import type { GalleryItem, GalleryPage } from '@/lib/items/model'

/**
 * One layout per breakpoint: its column count and the classes that show it
 * only at that breakpoint. The media queries match Tailwind's `sm`, `lg` and
 * `xl` breakpoints, so CSS and `useColumnCount` agree on the visible layout.
 */
const LAYOUTS = [
  { className: 'grid grid-cols-2 sm:hidden', count: 2 },
  { className: 'hidden grid-cols-3 sm:grid lg:hidden', count: 3 },
  { className: 'hidden grid-cols-4 lg:grid xl:hidden', count: 4 },
  { className: 'hidden grid-cols-5 xl:grid', count: 5 },
] as const

/**
 * How many items load their image at once: enough to fill the first screen in
 * every layout. The rest wait until they come near it.
 */
const EAGER_ITEMS = 12

/**
 * How many items load their image before the others: a phone's first screen,
 * and the first row of the widest layout.
 */
const PRIORITY_ITEMS = 6

/**
 * The column count for the viewport, or `null` on the server and while
 * hydrating, when only CSS knows the viewport.
 */
function useColumnCount() {
  const sm = useMediaQuery('(min-width: 40rem)', null)
  const lg = useMediaQuery('(min-width: 64rem)', null)
  const xl = useMediaQuery('(min-width: 80rem)', null)
  if (sm === null) {
    return null
  }
  if (xl) {
    return 5
  }
  if (lg) {
    return 4
  }
  return sm ? 3 : 2
}

/**
 * Deals items into `count` columns round-robin: item `i` goes to column
 * `i % count`. Appending items never moves the ones already placed.
 */
export function distribute<T>(items: readonly T[], count: number) {
  const columns = Array.from({ length: count }, (): T[] => [])
  items.forEach((item, i) => {
    columns[i % count]?.push(item)
  })
  return columns
}

function GalleryColumns({
  className,
  count,
  items,
}: {
  className: string
  count: number
  items: readonly GalleryItem[]
}) {
  return (
    <div className={cn('items-start gap-3 sm:gap-4', className)}>
      {distribute(items, count).map((column, i) => (
        <div
          className='flex min-w-0 flex-col gap-3 sm:gap-4'
          data-gallery-column
          // biome-ignore lint/suspicious/noArrayIndexKey: a column is its index.
          key={i}
        >
          {column.map((item, row) => {
            const index = row * count + i
            return (
              <ItemCard
                eager={index < EAGER_ITEMS}
                fetchPriority={index < PRIORITY_ITEMS ? 'high' : undefined}
                item={item}
                key={item.id}
              />
            )
          })}
        </div>
      ))}
    </div>
  )
}

/**
 * Masonry grid of the items `query` lists, with a button to load the next page.
 *
 * The server can't know the viewport, so it renders one layout per
 * breakpoint and CSS shows the one that fits. Once hydrated, only the
 * visible layout stays mounted, with the same DOM nodes, so nothing moves.
 */
export function GalleryGrid<Key extends QueryKey>({
  empty = 'Nothing here yet.',
  filtered = false,
  query,
}: GalleryGridProps<Key>) {
  const {
    data,
    hasNextPage: cursor,
    isFetchingNextPage: loading,
    isFetchNextPageError: failed,
    fetchNextPage,
  } = useSuspenseInfiniteQuery(query)
  const items = data.pages.flatMap(page => page.items)
  const columnCount = useColumnCount()

  if (items.length === 0) {
    const message = filtered ? 'No items match these filters.' : empty
    return <p className='text-muted-foreground py-24 text-center'>{message}</p>
  }

  return (
    <>
      {LAYOUTS.map(layout =>
        columnCount === null || columnCount === layout.count ? (
          <GalleryColumns
            className={layout.className}
            count={layout.count}
            items={items}
            key={layout.count}
          />
        ) : null,
      )}
      {cursor ? (
        <div className='flex flex-col items-center gap-2 py-8'>
          <Button
            disabled={loading}
            onClick={() => fetchNextPage()}
            variant='outline'
          >
            {loading ? 'Loading…' : 'Show more'}
          </Button>
          {failed ? (
            <p className='text-destructive text-sm' role='alert'>
              Could not load more items. Try again.
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

interface GalleryGridProps<Key extends QueryKey> {
  /** What it says when there is nothing to list. */
  empty?: string
  /** Filters are on, so an empty list means nothing matched. */
  filtered?: boolean
  query: UseSuspenseInfiniteQueryOptions<
    GalleryPage,
    Error,
    InfiniteData<GalleryPage>,
    Key,
    string | undefined
  >
}
