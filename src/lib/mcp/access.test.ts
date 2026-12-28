import { describe, expect, it } from 'vitest'
import { listTools, ORIGIN, rpc, setup, tokenFor } from '@/test/mcp'

type State = Awaited<ReturnType<typeof setup>>

/** What the approval allows once a call is about to run. */
async function currentAccess(state: State, token: string) {
  const access = await state.mcpAccess(rpc(token, 'tools/list'))
  return access instanceof Response ? access : access.recheck()
}

describe('mcpAccess', () => {
  it.each([
    [false, false],
    [true, true],
  ])(
    'grants the owner access with canWrite from the scopes (%s)',
    async (write, canWrite) => {
      const state = await setup(ORIGIN, 'direct', write)
      const { access_token } = await tokenFor(state)
      expect(await currentAccess(state, access_token)).toEqual({ canWrite })
    },
  )

  it('stops writes when the current consent no longer covers them', async () => {
    const state = await setup(ORIGIN, 'direct', true)
    const { access_token } = await tokenFor(state)
    const consentTo = (scopes: string[]) =>
      state.sqlite
        .prepare('UPDATE oauthConsent SET scopes = ?')
        .run(JSON.stringify(scopes))
    consentTo(['mcp:read'])
    expect(await currentAccess(state, access_token)).toEqual({
      canWrite: false,
    })
    consentTo(['offline_access'])
    expect((await listTools(state, access_token)).status).toBe(403)
  })

  it('answers 401 with the OAuth challenge when the client is disabled', async () => {
    const state = await setup()
    const { access_token } = await tokenFor(state)
    state.sqlite.prepare('UPDATE oauthClient SET disabled = 1').run()
    const response = await listTools(state, access_token)
    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toContain(
      'resource_metadata=',
    )
  })

  it('writes the last use at most once a minute and keeps the first', async () => {
    const state = await setup()
    const { access_token } = await tokenFor(state)
    const usage = () =>
      state.sqlite
        .prepare('SELECT first_used_at, last_used_at FROM mcp_agent_usage')
        .get()
    const start = state.clock.now
    await listTools(state, access_token)
    state.clock.now = start + 59_999
    await listTools(state, access_token)
    expect(usage()).toEqual({ first_used_at: start, last_used_at: start })
    state.clock.now = start + 60_000
    await listTools(state, access_token)
    expect(usage()).toEqual({
      first_used_at: start,
      last_used_at: start + 60_000,
    })
  })

  it('does not record a rejected call as use', async () => {
    const state = await setup()
    const { access_token } = await tokenFor(state)
    state.sqlite.prepare('UPDATE user SET email = ?').run('other@example.com')
    expect((await listTools(state, access_token)).status).toBe(403)
    expect(
      state.sqlite.prepare('SELECT count(*) AS n FROM mcp_agent_usage').get(),
    ).toEqual({ n: 0 })
  })
})
