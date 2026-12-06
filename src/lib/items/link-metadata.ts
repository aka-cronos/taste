import { decodeHTML, decodeHTMLAttribute } from 'entities'
import { z } from 'zod'
import type { PublicFetcher } from '@/lib/items/fetch-url'
import {
  MAX_PAGE_BYTES,
  publicUrl,
  UnsafeUrlError,
} from '@/lib/items/fetch-url'

const TRAILING_DOT = /\.$/u
const YOUTUBE_VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/u
const ATTRIBUTE =
  /(?<name>[a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)'|(?<uq>[^\s"'=<>`]+)))?/gu
const META_OR_SKIP =
  /<!--[\s\S]*?(?:-->|$)|<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)|<style\b[^>]*>[\s\S]*?(?:<\/style\s*>|$)|<title\b[^>]*>(?<title>[\s\S]*?)(?:<\/title\s*>|$)|<meta\b(?<meta>(?:"[^"]*"|'[^']*'|[^>"'])*)>/giu

const youtubeMetadataSchema = z.object({
  thumbnail_url: z.string().optional(),
  title: z.string(),
})

export interface LinkMetadata {
  coverUrl: string | undefined
  description: string
  title: string | null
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

async function fetchYoutubeMetadata(
  videoUrl: string,
  fetchUrl: PublicFetcher,
): Promise<LinkMetadata> {
  let title: string | null = null
  let cover: string | undefined
  try {
    const endpoint = new URL('https://www.youtube.com/oembed')
    endpoint.searchParams.set('url', videoUrl)
    endpoint.searchParams.set('format', 'json')
    const page = await fetchUrl(endpoint.href, MAX_PAGE_BYTES)
    if (page.contentType !== 'application/json') {
      throw new Error('YouTube metadata must be JSON.')
    }
    const metadata = youtubeMetadataSchema.parse(
      JSON.parse(new TextDecoder().decode(page.bytes)),
    )
    title = metadata.title.trim().slice(0, 500) || null
    cover = metadata.thumbnail_url
  } catch {
    // YouTube metadata is optional: blocked or unavailable videos can still be saved.
  }
  return {
    coverUrl: resolveCoverUrl(cover, videoUrl),
    description: '',
    title,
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
  const videoUrl = youtubeVideoUrl(url)
  if (videoUrl) {
    return fetchYoutubeMetadata(videoUrl, fetchUrl)
  }
  try {
    return await fetchPageMetadata(url.href, fetchUrl)
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      throw error
    }
    return { coverUrl: undefined, description: '', title: null }
  }
}

export function pageMetadata(values: Map<string, string>, title: string) {
  return {
    cover: values.get('og:image') ?? values.get('twitter:image'),
    description: (
      values.get('og:description') ??
      values.get('description') ??
      ''
    ).slice(0, 10_000),
    title:
      (values.get('og:title') ?? decodeHTML(title)).trim().slice(0, 500) ||
      null,
  }
}
