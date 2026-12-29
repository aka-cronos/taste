/**
 * Requests a media file with each set of headers, first whole and then with
 * `Range: bytes=0-9`. Returns the status and body size of every answer, two
 * per set, in the order given.
 */
export const mediaAnswers = (
  url: URL,
  headerSets: readonly Record<string, string>[],
) =>
  Promise.all(
    headerSets.flatMap(headerSet =>
      [false, true].map(async ranged => {
        const headers = new Headers(headerSet)
        if (ranged) {
          headers.set('Range', 'bytes=0-9')
        }
        const response = await fetch(url, { headers })
        return {
          bytes: (await response.arrayBuffer()).byteLength,
          status: response.status,
        }
      }),
    ),
  )
