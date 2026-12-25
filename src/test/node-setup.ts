import { vi } from 'vitest'

// Return one worker-scoped mock module so `isolate: false` keeps `fetch-url.ts`
// and every test file bound to the same `resolve4` / `resolve6` spies.
vi.mock('node:dns/promises', () => import('@/test/dns'))
