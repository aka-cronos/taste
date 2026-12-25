import { cn } from 'cn'
import { FileTextIcon, LinkIcon } from 'lucide-react'
import { MediaImage } from '@/components/media-image'
import type { GalleryItem } from '@/lib/items/model'

/**
 * A small square for an item, or an icon when it has no image. Decorative:
 * name the item next to it. `className` sets its size.
 */
export function ItemThumbnail({
  className,
  item: { image, type },
}: {
  className: string
  item: Pick<GalleryItem, 'image' | 'type'>
}) {
  if (image) {
    return (
      <MediaImage
        alt=''
        boxClassName={cn('shrink-0 rounded-lg', className)}
        className='size-full object-cover'
        image={image}
        loading='lazy'
        src={image.previewUrl ?? image.url}
      />
    )
  }
  const Icon = type === 'link' ? LinkIcon : FileTextIcon
  return (
    <div
      className={cn(
        'bg-muted text-muted-foreground flex shrink-0 items-center justify-center rounded-lg',
        className,
      )}
    >
      <Icon aria-hidden className='size-1/3' />
    </div>
  )
}
