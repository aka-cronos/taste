// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import {
  anotherAgent,
  listTools,
  onlyAgent,
  refresh,
  setup,
  tokenFor,
} from '@/test/mcp'

describe('connected agents', () => {
  it('lists an approved agent as pending until its first call', async () => {
    const state = await setup()
    expect(await state.agents.list()).toEqual([])
    const { access_token } = await tokenFor(state)
    const pending = await onlyAgent(state)
    expect(pending).toMatchObject({ lastUsedAt: null, name: 'Test MCP' })
    expect(Math.abs(pending.approvedAt - Date.now())).toBeLessThan(60_000)
    await listTools(state, access_token)
    expect(await onlyAgent(state)).toEqual({
      ...pending,
      lastUsedAt: state.clock.now,
    })
  })

  it('falls back to the client ID for unnamed and disabled clients', async () => {
    const state = await anotherAgent(await setup())
    await tokenFor(state)
    expect((await onlyAgent(state)).name).toBe(state.client.client_id)
    state.sqlite
      .prepare("UPDATE oauthClient SET disabled = 1, name = 'Named'")
      .run()
    expect((await onlyAgent(state)).name).toBe(state.client.client_id)
  })

  it('cuts a disconnected agent off at once and leaves the others working', async () => {
    const state = await setup()
    const other = await anotherAgent(state, 'Other agent')
    const tokens = await tokenFor(state)
    const otherTokens = await tokenFor(other)
    expect((await listTools(state, tokens.access_token)).status).toBe(200)

    const target = (await state.agents.list()).find(
      agent => agent.name === 'Test MCP',
    )
    await state.agents.disconnect(target?.id ?? '')

    // The access token itself has not expired.
    expect((await listTools(state, tokens.access_token)).status).toBe(401)
    const rejected = await refresh(state, tokens.refresh_token)
    expect(rejected.status).toBe(400)
    expect(await rejected.json()).toMatchObject({ error: 'invalid_grant' })
    for (const table of ['oauthRefreshToken', 'oauthAccessToken']) {
      expect(
        state.sqlite
          .prepare(`SELECT count(*) AS n FROM ${table} WHERE clientId = ?`)
          .get(state.client.client_id),
      ).toEqual({ n: 0 })
    }

    expect((await onlyAgent(state)).name).toBe('Other agent')
    expect((await listTools(state, otherTokens.access_token)).status).toBe(200)
    expect((await refresh(other, otherTokens.refresh_token)).status).toBe(200)
  })

  it('reconnects through consent as pending, without reviving old tokens', async () => {
    const state = await setup()
    const old = await tokenFor(state)
    await listTools(state, old.access_token)
    await state.agents.disconnect((await onlyAgent(state)).id)
    const fresh = await tokenFor(state)
    expect((await onlyAgent(state)).lastUsedAt).toBeNull()
    // Tokens carry seconds: approve again in a later second than the old token.
    const issuedAt = JSON.parse(
      Buffer.from(old.access_token.split('.')[1] ?? '', 'base64url').toString(),
    ).iat
    state.sqlite
      .prepare('UPDATE oauthConsent SET createdAt = ?')
      .run(new Date((issuedAt + 1) * 1000).toISOString())
    expect((await listTools(state, old.access_token)).status).toBe(401)
    state.sqlite
      .prepare('UPDATE oauthConsent SET createdAt = ?')
      .run(new Date(issuedAt * 1000).toISOString())
    expect((await listTools(state, fresh.access_token)).status).toBe(200)
  })

  it('ignores an agent that is already gone', async () => {
    const state = await setup()
    await tokenFor(state)
    await state.agents.disconnect('missing')
    expect(await state.agents.list()).toHaveLength(1)
  })

  it('keeps the agent listed when removing its tokens fails', async () => {
    const state = await setup()
    await tokenFor(state)
    const { adapter } = await state.auth.$context
    const failure = vi
      .spyOn(adapter, 'deleteMany')
      .mockRejectedValueOnce(new Error('D1 unavailable'))
    const { id } = await onlyAgent(state)
    await expect(state.agents.disconnect(id)).rejects.toThrow('D1 unavailable')
    failure.mockRestore()
    expect((await onlyAgent(state)).id).toBe(id)
    await state.agents.disconnect(id)
    expect(await state.agents.list()).toEqual([])
  })
})
