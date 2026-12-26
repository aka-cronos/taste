import type { GalleryItem } from '@/lib/items/model'

const YOUTUBE_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com']
const YOUTUBE_VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/u
/** Pages that carry the video's id in their path instead of in `v`. */
const YOUTUBE_ID_PATH = /^\/(?:live|shorts)\/(?<id>[^/]+)\/?$/u
const VIMEO_HOSTS = ['vimeo.com', 'www.vimeo.com', 'player.vimeo.com']
const VIMEO_VIDEO_PATH = /^\/(?:[\w-]+\/)*\d+(?:\/[\da-f]+)?\/?$/u

/** A video that lives on another site: Taste links to it and copies nothing. */
export interface VideoLink {
  site: 'Vimeo' | 'YouTube'
  /** The video alone, without a start time or tracking. */
  url: string
}

function youtubeVideoId({ hostname, pathname, searchParams }: URL) {
  if (hostname === 'youtu.be') {
    return pathname.slice(1)
  }
  if (!YOUTUBE_HOSTS.includes(hostname)) {
    return null
  }
  return pathname === '/watch'
    ? searchParams.get('v')
    : YOUTUBE_ID_PATH.exec(pathname)?.groups?.id
}

function vimeoVideoUrl({ hostname, pathname, searchParams }: URL) {
  if (!(VIMEO_HOSTS.includes(hostname) && VIMEO_VIDEO_PATH.test(pathname))) {
    return null
  }
  const video = new URL(pathname, `https://${hostname}`)
  // Unlisted videos in the player are only readable with their hash.
  const hash = searchParams.get('h')
  if (hash) {
    video.searchParams.set('h', hash)
  }
  return video.href
}

/** The YouTube or Vimeo video `source` is the page of, or null. */
export function videoLink(source: string | null): VideoLink | null {
  const url = source ? URL.parse(source) : null
  if (!url) {
    return null
  }
  const id = youtubeVideoId(url)
  if (id && YOUTUBE_VIDEO_ID.test(id)) {
    return { site: 'YouTube', url: `https://www.youtube.com/watch?v=${id}` }
  }
  const vimeo = vimeoVideoUrl(url)
  return vimeo ? { site: 'Vimeo', url: vimeo } : null
}

/** The video a link item points to, or null. Other items only credit theirs. */
export function itemVideoLink({
  sourceUrl,
  type,
}: Pick<GalleryItem, 'sourceUrl' | 'type'>) {
  return type === 'link' ? videoLink(sourceUrl) : null
}
