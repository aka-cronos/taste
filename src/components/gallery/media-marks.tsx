import { cn } from 'cn'
import { PlayIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'

/**
 * "1/3" over the cover of an item with several files; nothing over one with a
 * single file. Its parent places it.
 */
export function MediaCount({
  className,
  count,
}: {
  className?: string
  count: number
}) {
  return count > 1 ? (
    <Badge
      className={cn('pointer-events-none absolute', className)}
      variant='secondary'
    >
      1/{count}
    </Badge>
  ) : null
}

/** A play icon that reads over any picture. What it means is up to its parent. */
export function PlayGlyph() {
  return (
    <span className='bg-background/80 text-foreground flex size-12 items-center justify-center rounded-full shadow-sm backdrop-blur-sm'>
      <PlayIcon aria-hidden className='size-5 translate-x-px fill-current' />
    </span>
  )
}

/** Marks a still as the cover of a video that plays on another site. */
export function PlayMark() {
  return (
    <div
      className='pointer-events-none absolute inset-0 flex items-center justify-center'
      data-play-mark
    >
      <PlayGlyph />
    </div>
  )
}
