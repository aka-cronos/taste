/**
 * The largest request, in bytes. It fits the largest single file, a 15 MB clip
 * (20 MB in base64), or 17 MB of files together, with room for the item's text.
 * Do not raise it: a call holds several copies of the request, so saving that
 * clip already peaks near 110 MB of the 128 MB a Worker has.
 */
export const MAX_REQUEST_BYTES = 24 * 1024 * 1024

/** How long a request may take to arrive: the largest one at about 3 Mbps. */
const MAX_WAIT_MS = 60_000

/**
 * Reads a JSON request body within a size and a time, or returns the ready
 * error response. It decodes the bytes as they arrive, to hold one copy only.
 */
export async function readJsonBody(
  body: Request['body'],
  {
    maxBytes = MAX_REQUEST_BYTES,
    signal = AbortSignal.timeout(MAX_WAIT_MS),
  }: { maxBytes?: number; signal?: AbortSignal } = {},
): Promise<{ json: unknown } | Response> {
  let text: string | null
  try {
    text = await readText(body, maxBytes, signal)
  } catch {
    return signal.aborted
      ? rpcError(408, -32_000, 'The request body took too long to arrive.')
      : rpcError(400, -32_700, 'The request body could not be read.')
  }
  if (text === null) {
    return rpcError(
      413,
      -32_000,
      `The request body must not exceed ${maxBytes} bytes.`,
    )
  }
  try {
    return { json: JSON.parse(text) }
  } catch {
    return rpcError(400, -32_700, 'The request body is not valid JSON.')
  }
}

/** The body as text, or null when it is over `maxBytes`. */
async function readText(
  body: Request['body'],
  maxBytes: number,
  signal: AbortSignal,
) {
  if (!body) {
    return ''
  }
  const reader = body.getReader()
  const aborted = new Promise<never>((_, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) {
      abort()
    }
    signal.addEventListener('abort', abort, { once: true })
  })
  const next = () => Promise.race([aborted, reader.read()])
  const decoder = new TextDecoder()
  let length = 0
  let text = ''
  try {
    let read = await next()
    while (!read.done) {
      length += read.value.byteLength
      if (length > maxBytes) {
        return null
      }
      text += decoder.decode(read.value, { stream: true })
      // biome-ignore lint/performance/noAwaitInLoops: read the bounded stream sequentially
      read = await next()
    }
    return text + decoder.decode()
  } finally {
    // Not awaited: a body that stopped arriving may never settle it.
    reader.cancel().catch(() => undefined)
  }
}

function rpcError(status: number, code: number, message: string) {
  return Response.json(
    { error: { code, message }, id: null, jsonrpc: '2.0' },
    { status },
  )
}
