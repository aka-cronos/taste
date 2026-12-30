import type { z } from 'zod'

/**
 * Calls a server function with input its types forbid, as a client that
 * ignores them could.
 */
export async function callUnchecked(serverFunction: unknown, data: unknown) {
  if (typeof serverFunction !== 'function') {
    throw new Error('Expected a server function.')
  }
  return await serverFunction({ data })
}

type Validator = z.ZodType | ((input: unknown) => unknown)

/** Checks input as Start does: a schema's issues become the error's text. */
async function runValidator(validator: Validator, input: unknown) {
  if (typeof validator === 'function') {
    return validator(input)
  }
  const result = await validator['~standard'].validate(input)
  if (result.issues) {
    throw new Error(JSON.stringify(result.issues, undefined, 2))
  }
  return result.value
}

type Context = Record<string, unknown>

type Middleware = (args: {
  context: Context
  next: (patch?: { context?: Context }) => Promise<unknown>
}) => unknown

/**
 * A stand-in for `@tanstack/react-start`'s `createServerFn` and
 * `createMiddleware`, for testing owner gating through the exported server
 * functions: calling one runs its declared middleware in order (with the
 * context each passes to `next`), then the validator, then the handler.
 * It covers only the builder calls this app uses. Wire it with:
 *
 * ```ts
 * vi.mock('@tanstack/react-start', async () =>
 *   (await import('@/test/server-functions')).createServerFunctionFake(),
 * )
 * ```
 */
export function createServerFunctionFake() {
  return {
    createMiddleware: () => ({
      server: (middleware: Middleware) => middleware,
    }),
    createServerFn: () => {
      let chain: readonly Middleware[] = []
      let validator: Validator = input => input
      const builder = {
        handler:
          (handler: (args: { context: Context; data: unknown }) => unknown) =>
          (args?: { data?: unknown }) => {
            const run = async (
              index: number,
              context: Context,
            ): Promise<unknown> => {
              const middleware = chain[index]
              if (!middleware) {
                return handler({
                  context,
                  data: await runValidator(validator, args?.data),
                })
              }
              return await middleware({
                context,
                next: patch =>
                  run(index + 1, { ...context, ...patch?.context }),
              })
            }
            return run(0, {})
          },
        middleware: (value: readonly Middleware[]) => {
          chain = value
          return builder
        },
        validator: (value: Validator) => {
          validator = value
          return builder
        },
      }
      return builder
    },
  }
}
