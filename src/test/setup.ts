import { beforeEach, vi } from 'vitest'
import { DESKTOP_WIDTH, setViewport } from '@/test/viewport'

vi.mock('@/lib/bootstrap', () => ({ getBootstrap: vi.fn() }))

// Node environment tests have no window to give a viewport.
if (typeof window !== 'undefined') {
  beforeEach(() => {
    setViewport(DESKTOP_WIDTH)
  })
}
