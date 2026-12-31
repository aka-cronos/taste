import { decodeHTML, decodeHTMLAttribute } from 'entities'
import { z } from 'zod'
import type { PublicFetcher } from '@/lib/items/fetch-url'
import {
  MAX_PAGE_BYTES,
  publicUrl,
  UnsafeUrlError,
} from '@/lib/items/fetch-url'
import { MAX_ITEM_TEXT_LENGTH } from '@/lib/items/intake-schema'
import type { VideoLink } from '@/lib/items/video-link'
import { videoLink } from '@/lib/items/video-link'

const MAX_TITLE_LENGTH = 500
const TRAILING_DOT = /\.$/u
// Matches pinterest.com, its country subdomains and its country domains.
const PINTEREST_HOST =
  /^(?:[a-z]+\.)?pinterest\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/u
const PINTEREST_PIN_PATH = /^\/pin\/(?:[^/]+--)?(?<id>\d+)\/?$/u
const ATTRIBUTE =
  /(?<name>[a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)'|(?<uq>[^\s"'=<>`]+)))?/gu
const OPENING =
  /<(?:!--|(?<meta>meta)\b|(?<title>title)\b|(?<script>script)\b|style\b)/giu
const TITLE_CLOSING = /<\/title\s*>/giu
const SCRIPT_CLOSING = /<\/script\s*>/giu
const STYLE_CLOSING = /<\/style\s*>/giu
const QUOTE_OR_TAG_END = /["'>]/gu

const oembedSchema = z.object({
  description: z.string().catch(''),
  thumbnail_url: z.string().optional(),
  title: z.string(),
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

/** The URL of the video `source` is the page of, when it is on `site`. */
function videoUrlOn(site: VideoLink['site'], source: URL) {
  const video = videoLink(source)
  return video?.site === site ? video.url : null
}

function pinterestPinUrl(url: URL) {
  const id = PINTEREST_HOST.test(url.hostname)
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
    mediaUrl: url => videoUrlOn('YouTube', url),
    params: { format: 'json' },
  },
  {
    endpoint: 'https://vimeo.com/api/oembed.json',
    fallsBackToPage: true,
    mediaUrl: url => videoUrlOn('Vimeo', url),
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
  const url = new URL(source)
  url.hostname = url.hostname.replace(TRAILING_DOT, '')
  for (const provider of OEMBED_PROVIDERS) {
    const mediaUrl = provider.mediaUrl(url)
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

function execFrom(pattern: RegExp, html: string, from: number) {
  pattern.lastIndex = from
  return pattern.exec(html)
}

/** The index of the `>` that ends a tag, ignoring any inside quotes, or -1. */
function quotedTagEnd(html: string, from: number) {
  let found = execFrom(QUOTE_OR_TAG_END, html, from)
  while (found && found[0] !== '>') {
    const closingQuote = html.indexOf(found[0], found.index + 1)
    if (closingQuote === -1) {
      return -1
    }
    found = execFrom(QUOTE_OR_TAG_END, html, closingQuote + 1)
  }
  return found?.index ?? -1
}

interface ScannedElement {
  /** Where the next search starts: the end of the HTML when it never closes. */
  end: number
  meta?: string
  title?: string
}

function scanElement(html: string, opening: RegExpExecArray): ScannedElement {
  const { groups } = opening
  const openingEnd = opening.index + opening[0].length
  const unclosed = { end: html.length }

  if (opening[0] === '<!--') {
    const commentEnd = html.indexOf('-->', openingEnd)
    return commentEnd === -1 ? unclosed : { end: commentEnd + '-->'.length }
  }
  if (groups?.meta) {
    const tagEnd = quotedTagEnd(html, openingEnd)
    return tagEnd === -1
      ? unclosed
      : { end: tagEnd + 1, meta: html.slice(openingEnd, tagEnd) }
  }

  const tagEnd = html.indexOf('>', openingEnd)
  if (tagEnd === -1) {
    return unclosed
  }
  const textStart = tagEnd + 1
  if (groups?.title) {
    const closing = execFrom(TITLE_CLOSING, html, textStart)
    return {
      end: closing ? closing.index + closing[0].length : html.length,
      title: html.slice(textStart, closing?.index),
    }
  }
  const closing = execFrom(
    groups?.script ? SCRIPT_CLOSING : STYLE_CLOSING,
    html,
    textStart,
  )
  return closing ? { end: closing.index + closing[0].length } : unclosed
}

/**
 * Walks the HTML and yields what it reads, carrying `meta` and `title` text only
 * from outside comments, scripts and styles.
 *
 * Runs in linear time: every search starts where the last one ended, and an
 * element that never closes takes the rest of the HTML, so no text is searched
 * again for the same ending.
 */
function* scanElements(html: string) {
  let opening = execFrom(OPENING, html, 0)
  while (opening) {
    const element = scanElement(html, opening)
    yield element
    opening = execFrom(OPENING, html, element.end)
  }
}

/**
 * Extracts `<meta>` values and `<title>` text from HTML without depending on
 * Workers-only globals, so Workers and Node tests run the exact same parser.
 */
export function parseHtmlMetadata(html: string) {
  const values = new Map<string, string>()
  let title = ''
  for (const element of scanElements(html)) {
    if (element.title !== undefined) {
      title += element.title
    } else if (element.meta !== undefined) {
      const { content, key } = parseMetaAttributes(element.meta)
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
          description: fields.description.slice(0, MAX_ITEM_TEXT_LENGTH),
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
  const page = await fetchUrl(sourceUrl, MAX_PAGE_BYTES, 'truncate')
  if (
    page.contentType !== 'text/html' &&
    page.contentType !== 'application/xhtml+xml'
  ) {
    throw new Error('The URL must point to a web page.')
  }
  // `stream` drops a character cut by the limit instead of decoding it as `�`.
  const html = new TextDecoder().decode(page.bytes, { stream: true })
  const metadata = parseHtmlMetadata(html)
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
    ).slice(0, MAX_ITEM_TEXT_LENGTH),
    title:
      (values.get('og:title') ?? decodeHTML(title))
        .trim()
        .slice(0, MAX_TITLE_LENGTH) || null,
  }
}
