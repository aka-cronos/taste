import {
  cleanup,
  configure,
  getConfig,
  prettyDOM,
} from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { getAgents } from '@/lib/mcp/agents-server'
import { stubBootstrap } from '@/test/router'
import { DESKTOP_WIDTH, setViewport } from '@/test/viewport'

// The server functions behind the root layout, which every page renders.
vi.mock('@/lib/bootstrap', () => ({ getBootstrap: vi.fn() }))
vi.mock('@/lib/mcp/agents-server', () => ({
  disconnectAgent: vi.fn(),
  getAgents: vi.fn(),
}))

/** Whether `waitFor` or `findBy*` is trying its callback. */
function isPolling() {
  // Testing Library sets this flag but leaves it out of its types.
  const config: object = getConfig()
  return (
    '_disableExpensiveErrorDiagnostics' in config &&
    config._disableExpensiveErrorDiagnostics === true
  )
}

Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
  configurable: true,
  value: true,
  writable: true,
})
// Vitest looks up which timers there are to fake only once per worker, the first
// time. Here no test has stubbed any yet, which later files would be left with.
vi.useFakeTimers({ toFake: ['Date'] })
vi.useRealTimers()
// jsdom has no scrolling; the router scrolls to the top on every load.
window.scrollTo = () => undefined

// `waitFor` and `findBy*` drop the error of every poll but the last, and add
// the DOM to that one themselves, so do not print the page on each poll.
configure({
  getElementError(message, container) {
    const error = new Error(
      [message, isPolling() ? '' : prettyDOM(container)]
        .filter(Boolean)
        .join('\n\n'),
    )
    error.name = 'TestingLibraryElementError'
    return error
  },
})

beforeEach(() => {
  setViewport(DESKTOP_WIDTH)
  stubBootstrap({})
  vi.mocked(getAgents).mockResolvedValue([])
})

afterEach(cleanup)
