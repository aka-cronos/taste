import { WorkerEntrypoint } from 'cloudflare:workers'
import { CANCEL_HEADER } from './cancel-header'

interface CallerEnv {
  APP: Fetcher
  TURNS: Service<Turns>
}

export class Turns extends WorkerEntrypoint {
  // biome-ignore lint/style/useThisInClassMethods: RPC only exposes instance methods
  next() {
    return true
  }
}

/**
 * Passes requests on to the app. With `CANCEL_HEADER`, it cancels the app's
 * request after that many event-loop turns, as when a visitor leaves. Turns
 * and not milliseconds: workerd runs ready work before it looks at timers.
 */
export default {
  async fetch(request, env) {
    const turns = request.headers.get(CANCEL_HEADER)
    if (turns === null) {
      return env.APP.fetch(request)
    }
    const controller = new AbortController()
    const cookie = request.headers.get('cookie')
    const outcome = env.APP.fetch(request.url, {
      headers: cookie ? { cookie } : undefined,
      signal: controller.signal,
    }).then(
      () => 'answered',
      () => 'canceled',
    )
    for (let turn = 0; turn < Number(turns); turn += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each call is one turn
      await env.TURNS.next()
    }
    controller.abort()
    return new Response(await outcome)
  },
} satisfies ExportedHandler<CallerEnv>
