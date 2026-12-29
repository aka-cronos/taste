import type { Browser } from '@e2e-dev/web'
import { z } from 'zod'
import { holdResponse } from './hydration'

/** Route pattern of every server function request. */
export const serverFunctionRoute = '**/_serverFn/**'

const serverFunctionSchema = z.object({ export: z.string() })

/** The name of the server function a request URL calls, such as `getInbox`. */
export function serverFunction(url: string) {
  const id = new URL(url).pathname.split('/').at(-1) ?? ''
  const { export: name } = serverFunctionSchema.parse(
    JSON.parse(Buffer.from(id, 'base64url').toString()),
  )
  return name.split('_createServerFn_')[0]
}

/**
 * Keeps requests to the server function `name` waiting until `release` is
 * called; `requested` resolves when the first one arrives. The caller removes
 * the `serverFunctionRoute` route.
 */
export async function holdServerFunction(browser: Browser, name: string) {
  const requested = holdResponse()
  const response = holdResponse()
  await browser.route(serverFunctionRoute, async route => {
    if (serverFunction(route.request.url) === name) {
      requested.release()
      await response.pending
    }
    await route.continue()
  })
  return { release: response.release, requested: requested.pending }
}
