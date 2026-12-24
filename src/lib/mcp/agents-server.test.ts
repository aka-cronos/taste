// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { disconnectAgent, getAgents } from '@/lib/mcp/agents-server'
import { cookieHeader, createTestAuth } from '@/test/auth'
import { ownerFromHeaders, storage } from '@/test/server-env'

const session = vi.hoisted((): { auth: unknown; headers: Headers } => ({
  auth: undefined,
  headers: new Headers(),
}))

vi.unmock('@/lib/mcp/agents-server')
vi.mock('@tanstack/react-start', async () =>
  (await import('@/test/server-functions')).createServerFunctionFake(),
)
vi.mock('cloudflare:workers', async () =>
  (await import('@/test/server-env')).createWorkersFake(),
)
vi.mock('@/lib/auth/request', async () =>
  (await import('@/test/server-env')).createAuthRequestFake(),
)
vi.mock('@/lib/auth/server', () => ({ getAuth: () => session.auth }))
vi.mock('@tanstack/react-start/server', () => ({
  getRequestHeaders: () => session.headers,
}))

const count = (table: string) =>
  storage.db.prepare(`SELECT count(*) AS n FROM ${table}`).first('n')

beforeEach(async () => {
  const { auth, db, signInWithGoogle, sqlite } = await createTestAuth()
  session.auth = auth
  session.headers = new Headers({
    cookie: cookieHeader(await signInWithGoogle()),
  })
  storage.db = db
  const user = sqlite.prepare('SELECT id FROM user').get()
  const { adapter } = await auth.$context
  await adapter.create({
    data: {
      clientId: 'agent-client',
      name: 'Agent',
      redirectUris: ['https://client.example.com/callback'],
    },
    model: 'oauthClient',
  })
  await adapter.create({
    data: {
      clientId: 'agent-client',
      createdAt: new Date(),
      scopes: ['mcp:read'],
      updatedAt: new Date(),
      userId: String(user?.id),
    },
    model: 'oauthConsent',
  })
})

describe('agent server functions', () => {
  it('reject anyone but the owner before reading or removing agents', async () => {
    ownerFromHeaders.mockResolvedValue(null)
    await expect(getAgents()).rejects.toMatchObject({ status: 401 })
    await expect(
      disconnectAgent({ data: { id: 'any' } }),
    ).rejects.toMatchObject({ status: 401 })
    expect(await count('oauthConsent')).toBe(1)
  })

  it('list and disconnect agents for the owner', async () => {
    ownerFromHeaders.mockResolvedValue({ email: 'owner@example.com' })
    const [agent] = await getAgents()
    expect(agent).toMatchObject({ lastUsedAt: null, name: 'Agent' })
    await disconnectAgent({ data: { id: agent?.id ?? '' } })
    expect(await getAgents()).toEqual([])
  })
})
