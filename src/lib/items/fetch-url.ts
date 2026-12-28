// biome-ignore-all lint/style/noExcessiveClassesPerFile: the two ways this module refuses a URL, which callers tell apart
import { resolve4, resolve6 } from 'node:dns/promises'
import { isIP } from 'node:net'

const IPV4 = /^\d+\.\d+\.\d+\.\d+$/u
const GLOBAL_IPV6 = /^[23]/u
const IP_BRACKETS = /^\[|\]$/gu
const TRAILING_DOT = /\.$/u

export const MAX_PAGE_BYTES = 1024 * 1024

export class UnsafeUrlError extends Error {}
/** The response is larger than the caller accepts. */
export class TooLargeError extends Error {}

export function isPublicAddress(address: string): boolean {
  if (IPV4.test(address)) {
    const [a = 0, b = 0] = address.split('.').map(Number)
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19))
    )
  }
  // Restrict IPv6 to global unicast; mapped IPv4 and transition networks are excluded.
  if (isIP(address) !== 6) {
    return false
  }
  const value = new URL(`http://[${address}]/`).hostname.slice(1, -1)
  const [prefix, subnet = '0'] = value.split(':')
  return (
    GLOBAL_IPV6.test(value) &&
    !(
      prefix === '2001' &&
      (Number.parseInt(subnet || '0', 16) <= 0x1_ff || subnet === 'db8')
    ) &&
    !value.startsWith('3fff:') &&
    !value.startsWith('2002:')
  )
}

export function publicUrl(value: string) {
  const url = new URL(value)
  const host = url.hostname.replace(IP_BRACKETS, '').replace(TRAILING_DOT, '')
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    (url.port && url.port !== '80' && url.port !== '443') ||
    !(host.includes('.') || host.includes(':')) ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    (isIP(host) && !isPublicAddress(host))
  ) {
    throw new UnsafeUrlError('Use a public HTTP or HTTPS URL.')
  }
  url.hash = ''
  return url
}

/** What to do with a body over the limit: refuse it, or keep its first bytes. */
export type Overflow = 'reject' | 'truncate'

export async function readLimited(
  response: Response,
  limit: number,
  overflow: Overflow = 'reject',
) {
  const reader = response.body?.getReader()
  if (!reader) {
    return new Uint8Array()
  }
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    let read = await reader.read()
    while (!read.done) {
      const room = limit - length
      if (overflow === 'reject' && read.value.byteLength > room) {
        throw new TooLargeError('The file or page is too large.')
      }
      const chunk = read.value.subarray(0, room)
      chunks.push(chunk)
      length += chunk.byteLength
      if (overflow === 'truncate' && length === limit) {
        break
      }
      // biome-ignore lint/performance/noAwaitInLoops: read the bounded stream sequentially
      read = await reader.read()
    }
  } finally {
    // A failed cancel must not replace the bytes or the error of the read.
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

export interface FetchedResource {
  bytes: Uint8Array
  contentType: string
}

export type PublicFetcher = (
  url: string,
  limit: number,
  overflow?: Overflow,
) => Promise<FetchedResource>

export async function fetchPublicUrl(
  value: string,
  limit: number,
  overflow?: Overflow,
): Promise<FetchedResource> {
  const url = publicUrl(value)
  const host = url.hostname.replace(IP_BRACKETS, '')
  if (!isIP(host)) {
    const answers = await Promise.allSettled([resolve4(host), resolve6(host)])
    const addresses = answers.flatMap(answer =>
      answer.status === 'fulfilled' ? answer.value : [],
    )
    if (addresses.some(address => !isPublicAddress(address))) {
      throw new UnsafeUrlError('The URL must resolve to public addresses.')
    }
    if (!addresses.length) {
      throw new Error('The URL must resolve to public addresses.')
    }
  }
  // Workers global fetch also blocks private destinations at connection time,
  // including a DNS change between the check above and the actual connection.
  const response = await fetch(url.href, {
    headers: { accept: 'text/html, image/*, video/mp4' },
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(
      response.status >= 300 && response.status < 400
        ? `The URL returned a redirect (HTTP ${response.status}). Redirects are not followed.`
        : `The URL could not be fetched (HTTP ${response.status}).`,
    )
  }
  const bytes = await readLimited(response, limit, overflow)
  return {
    bytes,
    contentType:
      response.headers
        .get('content-type')
        ?.split(';')[0]
        ?.trim()
        .toLowerCase() ?? '',
  }
}
