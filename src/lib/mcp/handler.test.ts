import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckedMcpAccess } from '@/lib/mcp/access'
import { readJsonBody } from '@/lib/mcp/body'
import { handleMcp } from '@/lib/mcp/handler'
import { createTestStore, fakeImages } from '@/test/items'

vi.mock('@/lib/mcp/body', () => ({ readJsonBody: vi.fn() }))
const createTools = vi.hoisted(() => vi.fn())
vi.mock('@/lib/mcp/tools', () => ({ createTools }))

const MESSAGE = { id: 1, jsonrpc: '2.0', method: 'tools/list' }

describe('handleMcp', () => {
  const steps: string[] = []
  const dispatch = vi.fn()
  const recheck = vi.fn<CheckedMcpAccess['recheck']>()
  const mcpAccess = vi.fn()
  const storage = { ...createTestStore(), images: fakeImages() }

  beforeEach(() => {
    steps.length = 0
    mcpAccess.mockReset().mockImplementation(() => {
      steps.push('access')
      return Promise.resolve({ recheck })
    })
    recheck.mockReset().mockImplementation(() => {
      steps.push('recheck')
      return Promise.resolve({ canWrite: true })
    })
    dispatch.mockReset().mockImplementation(() => {
      steps.push('dispatch')
      return Promise.resolve(new Response('served'))
    })
    vi.mocked(readJsonBody)
      .mockReset()
      .mockImplementation(() => {
        steps.push('body')
        return Promise.resolve({ json: MESSAGE })
      })
    createTools.mockReset().mockReturnValue({ fetch: dispatch })
  })

  const call = (method = 'POST') =>
    handleMcp(
      new Request('https://taste.example.com/mcp', { method }),
      mcpAccess,
      storage,
    )

  it('answers 401 and dispatches nothing when approval is gone after the body is read', async () => {
    recheck.mockResolvedValue(new Response(null, { status: 401 }))
    expect((await call()).status).toBe(401)
    expect(readJsonBody).toHaveBeenCalledOnce()
    expect(createTools).not.toHaveBeenCalled()
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('checks approval again between reading the body and dispatching it', async () => {
    expect(await (await call()).text()).toBe('served')
    expect(steps).toEqual(['access', 'body', 'recheck', 'dispatch'])
    expect(dispatch).toHaveBeenCalledWith(expect.any(Request), {
      parsedBody: MESSAGE,
    })
  })

  it('offers writes only when the approval allows them after the read', async () => {
    recheck.mockResolvedValue({ canWrite: false })
    await call()
    expect(createTools).toHaveBeenCalledWith(
      storage,
      'https://taste.example.com',
      { writes: false },
    )
  })

  it.each([400, 408, 413, 415])(
    'returns a body refused with %s without dispatching',
    async status => {
      vi.mocked(readJsonBody).mockResolvedValue(new Response(null, { status }))
      expect((await call()).status).toBe(status)
      expect(recheck).not.toHaveBeenCalled()
      expect(dispatch).not.toHaveBeenCalled()
    },
  )

  it('reads no body for a denied caller or another method', async () => {
    const get = await call('GET')
    expect(get.status).toBe(405)
    expect(get.headers.get('allow')).toBe('POST')
    mcpAccess.mockResolvedValue(new Response(null, { status: 401 }))
    expect((await call()).status).toBe(401)
    expect(readJsonBody).not.toHaveBeenCalled()
    expect(dispatch).not.toHaveBeenCalled()
  })
})
