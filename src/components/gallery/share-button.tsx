import { LinkIcon, Share2Icon } from 'lucide-react'
import type { ComponentProps } from 'react'
import { copyText } from '@/components/copy-text'
import { Button } from '@/components/ui/button'
import { useMediaQuery } from '@/hooks/use-media-query'
import type { GalleryItem } from '@/lib/items/model'
import { itemLabel } from '@/lib/items/model'
import { itemUrl } from '@/lib/items/share'

function isAbort(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'AbortError'
  )
}

/**
 * Shares a link through the system share sheet when the browser has one,
 * otherwise copies it and confirms with a toast. Closing the share sheet is
 * not an error; a share sheet that fails falls back to copying.
 */
export async function shareLink({
  title,
  url,
}: {
  title: string
  url: string
}) {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, url })
      return
    } catch (error) {
      if (isAbort(error)) {
        return
      }
    }
  }
  await copyText(url, 'link')
}

/**
 * Shares a published item's page: the system share sheet on touch devices,
 * a copied link everywhere else. Never render it for inbox items.
 */
export function ShareButton({
  item,
  ...props
}: { item: GalleryItem } & Omit<
  ComponentProps<typeof Button>,
  'aria-label' | 'children' | 'onClick'
>) {
  const touch = useMediaQuery('(pointer: coarse)', false)
  const label = touch ? 'Share' : 'Copy link'
  return (
    <Button
      aria-label={label}
      onClick={() => {
        const url = itemUrl(item.id, window.location.origin)
        return touch
          ? shareLink({ title: itemLabel(item), url })
          : copyText(url, 'link')
      }}
      title={label}
      type='button'
      {...props}
    >
      {touch ? <Share2Icon aria-hidden /> : <LinkIcon aria-hidden />}
    </Button>
  )
}
