import {
  isJsonContentType,
  readRequestBody,
} from '@modelcontextprotocol/server'

/**
 * The largest request, in bytes. It fits the largest single file, a 15 MB clip
 * (20 MB in base64), or 17 MB of files together, with room for the item's text.
 * Do not raise it: a call holds several copies of the request, so saving that
 * clip already peaks near 110 MB of the 128 MB a Worker has.
 */
const MAX_REQUEST_BYTES = 24 * 1024 * 1024

/** How long a request may take to arrive: the largest one at about 3 Mbps. */
const MAX_WAIT_MS = 60_000

/**
 * Reads the JSON body of a POST request within a size and a time, or returns
 * the ready error response. A body that is not declared as JSON is not read.
 */
export async function readJsonBody(
  request: Request,
  {
    maxBytes = MAX_REQUEST_BYTES,
    signal = AbortSignal.timeout(MAX_WAIT_MS),
  }: { maxBytes?: number; signal?: AbortSignal } = {},
): Promise<{ json: unknown } | Response> {
  if (!isJsonContentType(request.headers.get('content-type'))) {
    return rpcError(
      415,
      -32_000,
      'Unsupported Media Type: Content-Type must be application/json',
    )
  }
  const body = request.body && untilAborted(request.body, signal)
  // `duplex` is what Node asks of a streamed body; workerd's types lack it.
  const init = {
    body,
    duplex: 'half',
    headers: request.headers,
    method: 'POST',
  }
  let read: Awaited<ReturnType<typeof readRequestBody>>
  try {
    read = await readRequestBody(new Request(request.url, init), maxBytes)
  } catch {
    return signal.aborted
      ? rpcError(408, -32_000, 'The request body took too long to arrive.')
      : rpcError(400, -32_700, 'The request body could not be read.')
  }
  if (read.tooLarge) {
    // Not awaited: a body that stopped arriving may never settle it.
    body?.cancel().catch(() => undefined)
    return rpcError(
      413,
      -32_000,
      `The request body must not exceed ${maxBytes} bytes.`,
    )
  }
  try {
    return { json: JSON.parse(read.text) }
  } catch {
    return rpcError(400, -32_700, 'The request body is not valid JSON.')
  }
}

/**
 * The same bytes as `body`, failing once `signal` aborts. In workerd, piping
 * with a `signal` does not end a read that is already waiting for bytes.
 */
function untilAborted(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader()
  return new ReadableStream<Uint8Array>({
    cancel: reason => reader.cancel(reason),
    pull: async controller => {
      const read = await reader.read()
      if (signal.aborted) {
        return
      }
      if (read.done) {
        controller.close()
      } else {
        controller.enqueue(read.value)
      }
    },
    start: controller => {
      const abort = () => {
        controller.error(signal.reason)
        reader.cancel(signal.reason).catch(() => undefined)
      }
      if (signal.aborted) {
        abort()
      } else {
        signal.addEventListener('abort', abort, { once: true })
      }
    },
  })
}

function rpcError(status: number, code: number, message: string) {
  return Response.json(
    { error: { code, message }, id: null, jsonrpc: '2.0' },
    { status },
  )
}
