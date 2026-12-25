import { beforeEach, vi } from 'vitest'
import { DESKTOP_WIDTH, setViewport } from '@/test/viewport'

// The server functions behind the root layout, which every page renders.
vi.mock('@/lib/bootstrap', () => ({ getBootstrap: vi.fn() }))
vi.mock('@/lib/mcp/agents-server', () => ({
  disconnectAgent: vi.fn(),
  getAgents: vi.fn(),
}))

// Node environment tests have no window to give a viewport.
if (typeof window !== 'undefined') {
  beforeEach(() => {
    setViewport(DESKTOP_WIDTH)
  })
}
