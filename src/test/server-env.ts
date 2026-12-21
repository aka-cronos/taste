import { vi } from 'vitest'
import type { fakeBucket } from '@/test/items'
import { fakeImages } from '@/test/items'

/**
 * The storage a server function under test sees as `env.DB` and
 * `env.BUCKET`. Set both in `beforeEach`; the `cloudflare:workers` fake reads
 * them on every access, so a test can swap either one midway.
 */
export const storage = {} as {
  bucket: ReturnType<typeof fakeBucket>
  db: D1Database
}

/** The owner check server functions run; resolve it to an owner or `null`. */
export const ownerFromHeaders = vi.fn()

/*
 * One fake per module server functions reach outside the app. Each test file
 * wires them with one `vi.mock` call per module (Vitest hoists `vi.mock`, so
 * the calls stay in the test file), as `createServerFunctionFake` is wired:
 *
 * ```ts
 * vi.mock('cloudflare:workers', async () =>
 *   (await import('@/test/server-env')).createWorkersFake(),
 * )
 * vi.mock('@/lib/auth/request', async () =>
 *   (await import('@/test/server-env')).createAuthRequestFake(),
 * )
 * vi.mock('@tanstack/react-start/server', async () =>
 *   (await import('@/test/server-env')).createStartServerFake(),
 * )
 * ```
 */

/**
 * `cloudflare:workers`: `env.DB` and `env.BUCKET` read from `storage`, and an
 * `env.IMAGES` that never makes an image smaller.
 */
export function createWorkersFake() {
  return {
    env: {
      get BUCKET() {
        return storage.bucket
      },
      get DB() {
        return storage.db
      },
      IMAGES: fakeImages(),
    },
  }
}

/** `@/lib/auth/request`: the shared `ownerFromHeaders` mock. */
export function createAuthRequestFake() {
  return { ownerFromHeaders }
}

/** `@tanstack/react-start/server`: a request with no headers. */
export function createStartServerFake() {
  return { getRequestHeaders: () => new Headers() }
}
