// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ownerFromSession } from '@/lib/auth/owner'
import { serveMedia } from '@/lib/items/media'
import {
  anotherAgent,
  approve,
  authorize,
  exchangeCode,
  listTools,
  ORIGIN,
  OWNER,
  onlyAgent,
  refresh,
  rpc,
  setup,
  tokenFor,
} from '@/test/mcp'
import { tokensSchema } from '@/test/oauth'

afterEach(() => {
  vi.useRealTimers()
})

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

  it('refuses a disconnected agent on the memories tools, media saves and private files', async () => {
    const state = await setup(ORIGIN, 'direct', true)
    const get = vi.spyOn(state.bucket, 'get')
    const { access_token } = await tokenFor(state)
    const calls: [string, object][] = [
      ['get_taste_profile', {}],
      ['save_memory', { text: 'Quiet layouts with one accent.' }],
      [
        'save_item',
        {
          description: 'A tiny GIF.',
          media: [
            {
              base64:
                'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
              contentType: 'image/gif',
            },
          ],
          type: 'image',
        },
      ],
    ]
    const statuses = () =>
      Promise.all(
        calls.map(async ([name, args]) => {
          const response = await state.handle(
            rpc(access_token, 'tools/call', { arguments: args, name }),
          )
          expect(await response.text(), name).not.toContain('"isError":true')
          return response.status
        }),
      )
    const stored = () => ({
      files: state.bucket.put.mock.calls.length,
      items: state.sqlite.prepare('SELECT id FROM items').all(),
      memories: state.sqlite.prepare('SELECT id FROM memories').all(),
    })
    // The agent's token is no session, so it never opens a private file.
    const privateFile = async () => {
      const key = state.bucket.put.mock.calls[0]?.[0]
      if (!key) {
        throw new Error('Expected a stored file.')
      }
      const headers = { authorization: `Bearer ${access_token}` }
      const { status } = await serveMedia({
        bucket: state.bucket,
        db: state.db,
        isOwner: async () =>
          ownerFromSession(
            await state.auth.api.getSession({ headers: new Headers(headers) }),
            OWNER,
          ) !== null,
        key,
        request: new Request(`${ORIGIN}/media/${key}`, { headers }),
      })
      return status
    }

    expect(await statuses()).toEqual([200, 200, 200])
    const before = stored()
    expect(before.items).toHaveLength(1)
    expect(before.memories).toHaveLength(1)
    expect(await privateFile()).toBe(404)

    await state.agents.disconnect((await onlyAgent(state)).id)
    expect(await statuses()).toEqual([401, 401, 401])
    expect(stored()).toEqual(before)
    expect(await privateFile()).toBe(404)
    expect(get).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ onlyIf: expect.anything() }),
    )
  })

  it('reconnects as pending, without reviving old tokens approved in the same second', async () => {
    // Tokens and consents carry whole seconds, so the dates cannot tell them apart.
    vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] })
    const state = await setup()
    const old = await tokenFor(state)
    await listTools(state, old.access_token)
    await state.agents.disconnect((await onlyAgent(state)).id)
    const fresh = await tokenFor(state)
    expect((await onlyAgent(state)).lastUsedAt).toBeNull()
    expect((await listTools(state, old.access_token)).status).toBe(401)
    expect((await listTools(state, fresh.access_token)).status).toBe(200)
  })

  it.each([
    ['before the consent is checked', 'findOne'],
    ['after the consent is checked', 'create'],
  ] as const)(
    'never revives a refresh that overlaps Disconnect %s',
    async (_, step) => {
      const state = await setup()
      const old = await tokenFor(state)
      const { id } = await onlyAgent(state)
      const { adapter } = await state.auth.$context
      const original = { ...adapter }
      const model = step === 'create' ? 'oauthRefreshToken' : 'oauthConsent'
      let overlapped = false
      const overlap = async (query: { model: string }) => {
        if (query.model === model && !overlapped) {
          overlapped = true
          await state.agents.disconnect(id)
        }
      }
      const spy =
        step === 'create'
          ? vi.spyOn(adapter, step).mockImplementation(async query => {
              await overlap(query)
              return original.create(query)
            })
          : vi.spyOn(adapter, step).mockImplementation(async query => {
              await overlap(query)
              return original.findOne(query)
            })
      const refreshed = await refresh(state, old.refresh_token)
      spy.mockRestore()
      expect(overlapped).toBe(true)
      expect(await state.agents.list()).toEqual([])

      const fresh = await tokenFor(state)
      if (step === 'findOne') {
        expect(refreshed.status).toBe(400)
      } else {
        // The provider had passed its last check, so it still answers.
        expect(refreshed.status).toBe(200)
        const late = tokensSchema.parse(await refreshed.json())
        expect((await listTools(state, late.access_token)).status).toBe(401)
        const again = await refresh(state, late.refresh_token)
        expect(again.status).toBe(400)
        expect(await again.json()).toMatchObject({ error: 'invalid_grant' })
      }
      expect((await listTools(state, fresh.access_token)).status).toBe(200)
      expect((await refresh(state, fresh.refresh_token)).status).toBe(200)
    },
  )

  it('rejects a code from a withdrawn approval after approving again', async () => {
    const state = await setup()
    const exchange = await approve(state)
    await state.agents.disconnect((await onlyAgent(state)).id)
    const fresh = await tokenFor(state)
    const rejected = await exchange()
    expect(rejected.status).toBe(400)
    expect(await rejected.json()).toMatchObject({ error: 'invalid_grant' })
    expect((await listTools(state, fresh.access_token)).status).toBe(200)
  })

  it.each([
    ['with the approval it already had', true],
    ['from the consent screen', false],
  ])(
    'never binds a code issued %s to a later approval',
    async (_, approved) => {
      const state = await setup()
      if (approved) {
        await tokenFor(state)
      }
      const { internalAdapter } = await state.auth.$context
      const store = internalAdapter.createVerificationValue
      const fresh: Awaited<ReturnType<typeof tokenFor>>[] = []
      // The provider has settled on a consent and is about to store the code.
      const spy = vi
        .spyOn(internalAdapter, 'createVerificationValue')
        .mockImplementationOnce(async data => {
          await state.agents.disconnect((await onlyAgent(state)).id)
          fresh.push(await tokenFor(state))
          return await store(data)
        })
      const late = approved
        ? await exchangeCode(state, await authorize(state))
        : await (await approve(state))()
      spy.mockRestore()
      expect(late.status).toBe(400)
      expect(await late.json()).toMatchObject({ error: 'invalid_grant' })
      expect(fresh).toHaveLength(1)
      const { access_token = '' } = fresh[0] ?? {}
      expect((await listTools(state, access_token)).status).toBe(200)
    },
  )

  it('reconnects without the consent screen while the approval stands', async () => {
    const state = await setup()
    await tokenFor(state)
    const exchanged = await exchangeCode(state, await authorize(state))
    expect(exchanged.status).toBe(200)
    const { access_token } = tokensSchema.parse(await exchanged.json())
    expect((await listTools(state, access_token)).status).toBe(200)
  })

  describe('that name no resource', () => {
    const resource = undefined

    it('get tokens for the MCP server, until they are disconnected', async () => {
      const state = await setup()
      const exchange = await approve(state, { resource })
      const exchanged = await exchange({ resource })
      expect(exchanged.status).toBe(200)
      const tokens = tokensSchema.parse(await exchanged.json())
      expect((await listTools(state, tokens.access_token)).status).toBe(200)
      await state.agents.disconnect((await onlyAgent(state)).id)
      expect((await listTools(state, tokens.access_token)).status).toBe(401)
      const refreshed = await refresh(state, tokens.refresh_token, { resource })
      expect(refreshed.status).toBe(400)
    })

    it('cannot exchange a code from a withdrawn approval', async () => {
      const state = await setup()
      const exchange = await approve(state, { resource })
      await state.agents.disconnect((await onlyAgent(state)).id)
      const rejected = await exchange({ resource })
      expect(rejected.status).toBe(400)
      expect(await rejected.json()).toMatchObject({ error: 'invalid_grant' })
    })

    it('cannot skip the check with an empty resource', async () => {
      const state = await setup()
      const exchange = await approve(state, { resource })
      const rejected = await exchange({ resource: '' })
      expect(rejected.status).toBe(400)
    })
  })

  describe('approved before tokens named their approval', () => {
    /** Leaves the stored refresh tokens as the previous version wrote them. */
    const forgetApproval = (
      { sqlite }: Awaited<ReturnType<typeof setup>>,
      resources = true,
    ) => {
      sqlite.prepare('UPDATE oauthRefreshToken SET referenceId = NULL').run()
      if (!resources) {
        sqlite.prepare('UPDATE oauthRefreshToken SET resources = NULL').run()
      }
    }

    it.each([true, false])(
      'keep refreshing without a new approval (stored resource: %s)',
      async stored => {
        const state = await setup()
        let { refresh_token } = await tokenFor(state)
        const { id } = await onlyAgent(state)
        forgetApproval(state, stored)
        for (const _ of ['first', 'second']) {
          // biome-ignore lint/performance/noAwaitInLoops: each refresh uses the token of the previous one
          const refreshed = await refresh(state, refresh_token, {
            resource: undefined,
          })
          expect(refreshed.status).toBe(200)
          const tokens = tokensSchema.parse(await refreshed.json())
          expect((await listTools(state, tokens.access_token)).status).toBe(200)
          ;({ refresh_token } = tokens)
        }
        expect((await onlyAgent(state)).id).toBe(id)
      },
    )

    it('stay cut off after Disconnect and a new approval', async () => {
      const state = await setup()
      const old = await tokenFor(state)
      forgetApproval(state)
      const stored = state.sqlite.prepare('SELECT * FROM oauthRefreshToken')
      const row = stored.get() ?? {}
      const refreshed = await refresh(state, old.refresh_token)
      const { access_token } = tokensSchema.parse(await refreshed.json())
      await state.agents.disconnect((await onlyAgent(state)).id)
      const fresh = await tokenFor(state)
      expect((await listTools(state, access_token)).status).toBe(401)
      // Even if the row outlives Disconnect.
      const columns = Object.keys(row)
      state.sqlite
        .prepare(
          `INSERT INTO oauthRefreshToken (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
        )
        .run(...Object.values(row))
      const rejected = await refresh(state, old.refresh_token)
      expect(rejected.status).toBe(400)
      expect(await rejected.json()).toMatchObject({ error: 'invalid_grant' })
      expect((await refresh(state, fresh.refresh_token)).status).toBe(200)
    })

    it('stay cut off when a refresh overlaps Disconnect', async () => {
      const state = await setup()
      const old = await tokenFor(state)
      forgetApproval(state)
      const { adapter } = await state.auth.$context
      const original = { ...adapter }
      const spy = vi
        .spyOn(adapter, 'create')
        .mockImplementationOnce(async query => {
          expect(query.model).toBe('oauthRefreshToken')
          await state.agents.disconnect((await onlyAgent(state)).id)
          return original.create(query)
        })
      const refreshed = await refresh(state, old.refresh_token)
      spy.mockRestore()
      const late = tokensSchema.parse(await refreshed.json())
      const fresh = await tokenFor(state)
      expect((await listTools(state, late.access_token)).status).toBe(401)
      expect((await refresh(state, late.refresh_token)).status).toBe(400)
      expect((await listTools(state, fresh.access_token)).status).toBe(200)
    })
  })

  it('keeps tokens working when the same approval is given again', async () => {
    const state = await setup()
    const first = await tokenFor(state)
    const { id } = await onlyAgent(state)
    const exchange = await approve(state, { prompt: 'consent' })
    expect((await exchange()).status).toBe(200)
    expect((await onlyAgent(state)).id).toBe(id)
    expect((await listTools(state, first.access_token)).status).toBe(200)
    expect((await refresh(state, first.refresh_token)).status).toBe(200)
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

describe('sign-in state', () => {
  it('is never taken for an authorization code', async () => {
    const state = await setup()
    const response = await state.auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-in/social`, {
        body: JSON.stringify({
          additionalData: { type: 'authorization_code' },
          provider: 'google',
        }),
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        method: 'POST',
      }),
    )
    expect(response.status, await response.clone().text()).toBe(200)
  })
})
