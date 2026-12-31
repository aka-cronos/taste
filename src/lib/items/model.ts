const WHITESPACE = /\s+/gu
const LEADING_WWW = /^www\./u

export const ITEM_TYPES = ['image', 'link', 'note'] as const
export type ItemType = (typeof ITEM_TYPES)[number]

export type ItemStatus = 'inbox' | 'published'
export type ItemOrigin = 'manual' | 'agent'

/**
 * An item as the public gallery sees it. Internal fields (status, origin,
 * content hash, R2 key) never leave the server.
 */
export interface GalleryItem {
  credit: Credit | null
  description: string
  id: string
  /**
   * The first of its media that is an image, for views that show one still
   * image; null when it has none.
   */
  image: GalleryImage | null
  /** Every stored file, in order; the first one is the cover. */
  media: GalleryMedia[]
  note: string | null
  publishedAt: number
  /** The original, as an http(s) URL. */
  sourceUrl: string | null
  tags: string[]
  title: string | null
  type: ItemType
}

/**
 * An item as the owner sees it, in any status: the gallery item plus its
 * status, where it came from, and the credit as stored (the editor needs the
 * raw values, not the computed label).
 */
export interface OwnerItem extends GalleryItem {
  creditAuthor: string | null
  creditUrl: string | null
  origin: ItemOrigin
  status: ItemStatus
}

/**
 * An item's image. The lighter versions are there only when they are smaller
 * than the original, so views fall back to `url`.
 */
export interface GalleryImage {
  /** For the item's detail: at most 2048 px on its long edge. */
  displayUrl?: string
  height: number | null
  originalBytes?: number
  /**
   * A tiny blurred version, as a `data:` URI made by this server, to show while
   * the image loads.
   */
  placeholder?: string
  /** For lists: at most 600 px wide. */
  previewUrl?: string
  /** The original. */
  url: string
  width: number | null
}

export type MediaKind = 'image' | 'video'

/**
 * One of an item's stored files. Videos have no lighter versions. Pages hold
 * placeholders inline, so only the item's `image` carries one; `itemFiles`
 * puts it back.
 */
export interface GalleryMedia extends Omit<GalleryImage, 'placeholder'> {
  kind: MediaKind
}

/** One of an item's files, ready to show. */
export interface ItemFile extends GalleryImage {
  kind: MediaKind
}

/**
 * Every file of an item, in order: the first one is its cover, which can be a
 * video even when the item has an `image`.
 */
export function itemFiles({
  image,
  media,
}: Pick<GalleryItem, 'image' | 'media'>): ItemFile[] {
  return media.map(file =>
    file.url === image?.url ? { ...file, ...image } : file,
  )
}

/** Images saved before their type was recorded have none. */
export function mediaKind(contentType: string | null): MediaKind {
  return contentType?.startsWith('video/') ? 'video' : 'image'
}

/** Who made the item and where to find the original. */
export interface Credit {
  /** The author's name, or the source's hostname when the author is unknown. */
  label: string
  url: string | null
}

export interface GalleryPage {
  items: GalleryItem[]
  /** Pass back to get the next page; null on the last page. */
  nextCursor: string | null
}

/** Public URL of a stored R2 object, served by the `/media/$` route. */
export function mediaUrl(key: string) {
  return `/media/${key.split('/').map(encodeURIComponent).join('/')}`
}

/** Text without differences of case, width or spacing, to compare it by. */
export function normalizeText(text: string) {
  return text.normalize('NFKC').trim().replace(WHITESPACE, ' ').toLowerCase()
}

export const MAX_TAG_LENGTH = 100

/**
 * Tags are unique per normalized name, so "Brutalism", " brutalism " and
 * "BRUTALISM" are the same tag.
 */
export function normalizeTagName(name: string) {
  return normalizeText(name)
}

/** The tags in a comma-separated text, as typed. */
export function splitTagInput(value: string) {
  return value
    .split(',')
    .map(tag => tag.trim())
    .filter(Boolean)
}

/**
 * The URL when it is an absolute http(s) URL, otherwise null. Stored URLs
 * come from agents and pasted links, so anything else (`javascript:`, data
 * URLs, garbage) is dropped before it reaches an `href`.
 */
export function safeHttpUrl(value: string | null | undefined) {
  if (!value) {
    return null
  }
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.href
      : null
  } catch {
    return null
  }
}

/**
 * How a link to an item's source or credit opens. Here because every view that
 * has one loads this module: one of its own would be one more request.
 */
export const SOURCE_LINK = {
  rel: 'noopener noreferrer nofollow',
  target: '_blank',
} as const

export function hostnameOf(url: string) {
  return new URL(url).hostname.replace(LEADING_WWW, '')
}

/** Best short label for an item, used as alt text and titles. */
export function itemLabel(item: GalleryItem) {
  return (
    item.title ||
    item.description ||
    (item.sourceUrl ? hostnameOf(item.sourceUrl) : null) ||
    `Untitled ${item.type}`
  )
}

/** Whether a listed item is in the inbox, where only the owner sees it. */
export function isInboxItem(item: GalleryItem | OwnerItem) {
  return 'status' in item && item.status === 'inbox'
}

/** What a view needs to show an item as a thumbnail with a name. */
export interface ItemSummary
  extends Pick<GalleryItem, 'id' | 'image' | 'type'> {
  label: string
}

export function itemSummary(item: GalleryItem): ItemSummary {
  return {
    id: item.id,
    image: item.image,
    label: itemLabel(item),
    type: item.type,
  }
}

/** How many items, as the interface says it: "1 item", "2 items". */
export function itemCountLabel(count: number) {
  return count === 1 ? '1 item' : `${count} items`
}

/**
 * The credit to show for an item: the author when known, linked to the
 * credit URL or else the source. Null only when there is neither an author
 * nor a usable link.
 */
export function creditFor(fields: {
  creditAuthor: string | null
  creditUrl: string | null
  sourceUrl: string | null
}): Credit | null {
  const url = safeHttpUrl(fields.creditUrl) ?? safeHttpUrl(fields.sourceUrl)
  const author = fields.creditAuthor?.trim()
  if (author) {
    return { label: author, url }
  }
  return url ? { label: hostnameOf(url), url } : null
}

/**
 * True when the credit only repeats the source (no author, same link), so a
 * view that already shows the source can skip it.
 */
export function creditRepeatsSource(
  item: Pick<GalleryItem, 'credit' | 'sourceUrl'>,
) {
  const { credit, sourceUrl } = item
  return Boolean(
    credit &&
      sourceUrl &&
      credit.url === sourceUrl &&
      credit.label === hostnameOf(sourceUrl),
  )
}
