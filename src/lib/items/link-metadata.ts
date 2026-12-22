import { decodeHTML, decodeHTMLAttribute } from 'entities'
import { z } from 'zod'
import type { PublicFetcher } from '@/lib/items/fetch-url'
import {
  MAX_PAGE_BYTES,
  publicUrl,
  UnsafeUrlError,
} from '@/lib/items/fetch-url'

const MAX_TITLE_LENGTH = 500
const MAX_DESCRIPTION_LENGTH = 10_000
const TRAILING_DOT = /\.$/u
const YOUTUBE_VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/u
const VIMEO_VIDEO_PATH = /^\/(?:[\w-]+\/)*\d+(?:\/[\da-f]+)?\/?$/u
// Matches pinterest.com, its country subdomains and its country domains.
const PINTEREST_HOST =
  /^(?:[a-z]+\.)?pinterest\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/u
const PINTEREST_PIN_PATH = /^\/pin\/(?:[^/]+--)?(?<id>\d+)\/?$/u
const ATTRIBUTE =
  /(?<name>[a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)'|(?<uq>[^\s"'=<>`]+)))?/gu
const META_OR_SKIP =
  /<!--[\s\S]*?(?:-->|$)|<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)|<style\b[^>]*>[\s\S]*?(?:<\/style\s*>|$)|<title\b[^>]*>(?<title>[\s\S]*?)(?:<\/title\s*>|$)|<meta\b(?<meta>(?:"[^"]*"|'[^']*'|[^>"'])*)>/giu

const oembedSchema = z.object({
  description: z.string().catch(''),
  thumbnail_url: z.string().optional().catch(undefined),
  title: z.string().catch(''),
})

export interface LinkMetadata {
  coverUrl: string | undefined
  description: string
  title: string | null
}

const NO_METADATA: LinkMetadata = {
  coverUrl: undefined,
  description: '',
  title: null,
}

interface OembedProvider {
  endpoint: string
  /** Whether the source page is worth reading when oEmbed gives nothing. */
  fallsBackToPage: boolean
  /** The URL to ask the endpoint about, or null when the source is not its media. */
  mediaUrl: (source: URL) => string | null
  params: Record<string, string>
}

interface OembedMedia {
  mediaUrl: string
  provider: OembedProvider
}

function youtubeVideoUrl(url: URL) {
  const host = url.hostname.replace(TRAILING_DOT, '')
  let id: string | null = null
  if (
    ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host) &&
    url.pathname === '/watch'
  ) {
    id = url.searchParams.get('v')
  } else if (host === 'youtu.be') {
    id = url.pathname.slice(1)
  }
  return id && YOUTUBE_VIDEO_ID.test(id)
    ? `https://www.youtube.com/watch?v=${id}`
    : null
}

function vimeoVideoUrl(url: URL) {
  const host = url.hostname.replace(TRAILING_DOT, '')
  if (
    !(
      ['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'].includes(host) &&
      VIMEO_VIDEO_PATH.test(url.pathname)
    )
  ) {
    return null
  }
  const video = new URL(url.pathname, `https://${host}`)
  // Unlisted videos in the player are only readable with their hash.
  const hash = url.searchParams.get('h')
  if (hash) {
    video.searchParams.set('h', hash)
  }
  return video.href
}

function pinterestPinUrl(url: URL) {
  const host = url.hostname.replace(TRAILING_DOT, '')
  const id = PINTEREST_HOST.test(host)
    ? PINTEREST_PIN_PATH.exec(url.pathname)?.groups?.id
    : undefined
  // The endpoint gives nothing for country domains and rejects slugs.
  return id ? `https://www.pinterest.com/pin/${id}/` : null
}

/** Sites whose official oEmbed endpoint gives a title or cover without a token. */
const OEMBED_PROVIDERS: OembedProvider[] = [
  {
    endpoint: 'https://www.youtube.com/oembed',
    // YouTube often answers servers with a redirect or a block (#34).
    fallsBackToPage: false,
    mediaUrl: youtubeVideoUrl,
    params: { format: 'json' },
  },
  {
    endpoint: 'https://vimeo.com/api/oembed.json',
    fallsBackToPage: true,
    mediaUrl: vimeoVideoUrl,
    // Without a width the thumbnail is only 295 px wide.
    params: { width: '1280' },
  },
  {
    endpoint: 'https://www.pinterest.com/oembed.json',
    fallsBackToPage: true,
    mediaUrl: pinterestPinUrl,
    params: {},
  },
]

function oembedMedia(source: URL): OembedMedia | null {
  for (const provider of OEMBED_PROVIDERS) {
    const mediaUrl = provider.mediaUrl(source)
    if (mediaUrl) {
      return { mediaUrl, provider }
    }
  }
  return null
}

function resolveCoverUrl(cover: string | undefined, sourceUrl: string) {
  if (!cover) {
    return
  }
  try {
    return new URL(cover, sourceUrl).href
  } catch {
    // Ignore malformed cover URLs so the link still saves cleanly.
  }
}

function parseMetaAttributes(raw: string) {
  let key: string | undefined
  let content: string | undefined
  for (const { groups } of raw.matchAll(ATTRIBUTE)) {
    const name = groups?.name?.toLowerCase()
    const value = groups?.dq ?? groups?.sq ?? groups?.uq
    if (value === undefined) {
      continue
    }
    if (name === 'property') {
      key = value
    } else if (name === 'name' && key === undefined) {
      key = value
    } else if (name === 'content' && content === undefined) {
      content = value
    }
  }
  return { content, key }
}

/**
 * Extracts `<meta>` values and `<title>` text from HTML without depending on
 * Workers-only globals, so Workers and Node tests run the exact same parser.
 */
export function parseHtmlMetadata(html: string) {
  const values = new Map<string, string>()
  let title = ''
  for (const { groups } of html.matchAll(META_OR_SKIP)) {
    if (groups?.title !== undefined) {
      title += groups.title
    } else if (groups?.meta !== undefined) {
      const { content, key } = parseMetaAttributes(groups.meta)
      const normalized = key?.toLowerCase()
      if (normalized && content && !values.has(normalized)) {
        values.set(normalized, decodeHTMLAttribute(content))
      }
    }
  }
  return pageMetadata(values, title)
}

/** Returns null when the endpoint fails or gives neither a title nor a cover. */
async function fetchOembedMetadata(
  { mediaUrl, provider }: OembedMedia,
  fetchUrl: PublicFetcher,
): Promise<LinkMetadata | null> {
  try {
    const endpoint = new URL(provider.endpoint)
    endpoint.search = new URLSearchParams({
      ...provider.params,
      url: mediaUrl,
    }).toString()
    const response = await fetchUrl(endpoint.href, MAX_PAGE_BYTES)
    if (response.contentType !== 'application/json') {
      return null
    }
    const fields = oembedSchema.parse(
      JSON.parse(new TextDecoder().decode(response.bytes)),
    )
    const title = fields.title.trim().slice(0, MAX_TITLE_LENGTH) || null
    const coverUrl = resolveCoverUrl(fields.thumbnail_url, mediaUrl)
    return title || coverUrl
      ? {
          coverUrl,
          description: fields.description.slice(0, MAX_DESCRIPTION_LENGTH),
          title,
        }
      : null
  } catch {
    // oEmbed is optional: blocked or unavailable media can still be saved.
    return null
  }
}

async function fetchPageMetadata(
  sourceUrl: string,
  fetchUrl: PublicFetcher,
): Promise<LinkMetadata> {
  const page = await fetchUrl(sourceUrl, MAX_PAGE_BYTES)
  if (
    page.contentType !== 'text/html' &&
    page.contentType !== 'application/xhtml+xml'
  ) {
    throw new Error('The URL must point to a web page.')
  }
  const metadata = parseHtmlMetadata(new TextDecoder().decode(page.bytes))
  return {
    coverUrl: resolveCoverUrl(metadata.cover, sourceUrl),
    description: metadata.description,
    title: metadata.title,
  }
}

export async function fetchLinkMetadata(
  sourceUrl: string,
  fetchUrl: PublicFetcher,
): Promise<LinkMetadata> {
  const url = publicUrl(sourceUrl)
  const media = oembedMedia(url)
  if (media) {
    const metadata = await fetchOembedMetadata(media, fetchUrl)
    if (metadata || !media.provider.fallsBackToPage) {
      return metadata ?? NO_METADATA
    }
  }
  try {
    return await fetchPageMetadata(url.href, fetchUrl)
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      throw error
    }
    return NO_METADATA
  }
}

export function pageMetadata(values: Map<string, string>, title: string) {
  return {
    cover: values.get('og:image') ?? values.get('twitter:image'),
    description: (
      values.get('og:description') ??
      values.get('description') ??
      ''
    ).slice(0, MAX_DESCRIPTION_LENGTH),
    title:
      (values.get('og:title') ?? decodeHTML(title))
        .trim()
        .slice(0, MAX_TITLE_LENGTH) || null,
  }
}
