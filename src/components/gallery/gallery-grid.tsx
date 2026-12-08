import { useSuspenseInfiniteQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { ItemCard } from '@/components/gallery/item-card'
import { Button } from '@/components/ui/button'
import { useMediaQuery } from '@/hooks/use-media-query'
import type { GalleryItem } from '@/lib/items/model'
import type { GalleryFilters } from '@/lib/items/search'
import { galleryQuery } from '@/lib/queries'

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
          {column.map(item => (
            <ItemCard item={item} key={item.id} />
          ))}
        </div>
      ))}
    </div>
  )
}

/**
 * Masonry grid of gallery items, with a button to load the next page.
 *
 * The server can't know the viewport, so it renders one layout per
 * breakpoint and CSS shows the one that fits. Once hydrated, only the
 * visible layout stays mounted, with the same DOM nodes, so nothing moves.
 */
export function GalleryGrid({ filtered = false, filters }: GalleryGridProps) {
  const {
    data,
    hasNextPage: cursor,
    isFetchingNextPage: loading,
    isFetchNextPageError: failed,
    fetchNextPage,
  } = useSuspenseInfiniteQuery(galleryQuery(filters))
  const items = data.pages.flatMap(page => page.items)
  const columnCount = useColumnCount()

  if (items.length === 0) {
    return (
      <p className='text-muted-foreground py-24 text-center'>
        {filtered ? 'No items match these filters.' : 'Nothing here yet.'}
      </p>
    )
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

interface GalleryGridProps {
  filtered?: boolean
  filters: GalleryFilters
}
