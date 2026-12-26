import { resolve4, resolve6 } from 'node:dns/promises'
import { beforeEach, vi } from 'vitest'

vi.mock('node:dns/promises', () => ({ resolve4: vi.fn(), resolve6: vi.fn() }))

// Every hostname resolves to a public address unless a test says otherwise.
beforeEach(() => {
  vi.mocked(resolve4).mockReset().mockResolvedValue(['93.184.216.34'])
  vi.mocked(resolve6).mockReset().mockResolvedValue([])
})
