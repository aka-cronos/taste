import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect } from 'e2e'
import { z } from 'zod'
import { callMcp, callTool, mcpAccessToken } from './support/mcp'
import { ownedTest, waitForItemInteractivity } from './support/owned'
import { publishNote } from './support/publish-note'

type OwnerFunctions = typeof import('../src/lib/memories/server')
const ownerModule = '/src/lib/memories/server.ts'
const instructionEvidence =
  /at least 2 saved items.*call save_memory.*as evidence/u
const skillEvidence = /at least 2\s+saved items, call `save_memory`/u
const profileMemory = z.strictObject({
  createdAt: z.number(),
  evidence: z.array(z.string()),
  id: z.string(),
  text: z.string(),
})
const memory = profileMemory.extend({
  origin: z.enum(['agent', 'manual']),
  publishedAt: z.number().nullable(),
  status: z.enum(['inbox', 'published']),
  updatedAt: z.number(),
})
const profile = z.strictObject({
  memories: z.array(profileMemory),
  notMyTaste: z.array(z.string()).max(20),
})

function toolData(reply: Awaited<ReturnType<typeof callTool>>): unknown {
  expect(reply.status).toBe(200)
  expect(reply.body.result?.isError).not.toBe(true)
  return JSON.parse(
    expect(reply.body.result?.content[0]?.text).toMatchSchema(z.string()),
  )
}

const test = ownedTest.extend<{
  memories: {
    create: (text: string) => Promise<z.infer<typeof memory>>
    createEvidence: () => Promise<string>
    discard: (id: string, text: string) => Promise<number>
    edit: (id: string, text: string) => Promise<z.infer<typeof memory>>
    remove: (id: string) => Promise<number>
    list: (status: 'inbox' | 'published') => Promise<unknown>
    propose: (
      token: string,
      text: string,
      evidence?: string[],
    ) => Promise<z.infer<typeof memory>>
    publish: (id: string) => Promise<number>
  }
}>({
  memories: async ({ app, browser, screen, ownedPaths }, use) => {
    const ids: string[] = []
    const discarded: string[] = []
    await app.open('/')
    try {
      await use({
        create: async text => {
          const created = await browser.evaluate(
            async ({ url, draft }) => {
              const { createMemory }: OwnerFunctions = await import(url)
              return {
                ...(await createMemory({
                  data: { text: draft, evidence: [] },
                })),
              }
            },
            { url: ownerModule, draft: text },
          )
          ids.push(created.id)
          return expect(created).toMatchSchema(memory)
        },
        createEvidence: async () => {
          const path = await publishNote(
            { app, screen },
            `Memory evidence ${randomUUID()}`,
          )
          ownedPaths.push(path)
          return path.split('/').at(-1) ?? ''
        },
        discard: async (id, text) => {
          const count = await browser.evaluate(
            async ({ url, memoryId }) => {
              const { discardMemories }: OwnerFunctions = await import(url)
              return discardMemories({ data: { ids: [memoryId] } })
            },
            { url: ownerModule, memoryId: id },
          )
          if (count === 1) {
            discarded.push(text)
          }
          return count
        },
        edit: async (id, text) => {
          const edited = await browser.evaluate(
            async ({ url, data }) => {
              const { editMemory }: OwnerFunctions = await import(url)
              return { ...(await editMemory({ data })) }
            },
            { url: ownerModule, data: { id, text, evidence: [] } },
          )
          return expect(edited).toMatchSchema(memory)
        },
        remove: id =>
          browser.evaluate(
            async ({ url, memoryId }) => {
              const { deleteMemories }: OwnerFunctions = await import(url)
              return deleteMemories({ data: { ids: [memoryId] } })
            },
            { url: ownerModule, memoryId: id },
          ),
        list: async status =>
          JSON.parse(
            await browser.evaluate(
              async ({ url, requestedStatus }) => {
                const { listMemories }: OwnerFunctions = await import(url)
                return JSON.stringify(
                  await listMemories({ data: { status: requestedStatus } }),
                )
              },
              { url: ownerModule, requestedStatus: status },
            ),
          ),
        propose: async (token, text, evidence = []) => {
          const reply = await callTool(app, token, 'save_memory', {
            text,
            evidence,
          })
          const saved = expect(toolData(reply)).toMatchSchema(memory)
          ids.push(saved.id)
          return saved
        },
        publish: id =>
          browser.evaluate(
            async ({ url, memoryId }) => {
              const { publishMemories }: OwnerFunctions = await import(url)
              return publishMemories({ data: { ids: [memoryId] } })
            },
            { url: ownerModule, memoryId: id },
          ),
      })
    } finally {
      if (ids.length > 0) {
        await app.open('/')
        await browser.evaluate(
          async ({ url, memoryIds, discardTexts }) => {
            const { createMemory, deleteMemories }: OwnerFunctions =
              await import(url)
            await deleteMemories({ data: { ids: memoryIds } })
            await discardTexts.reduce(async (prior, text) => {
              await prior
              // Restoring a discard clears it. Delete each restored row before
              // moving on because two discards can share normalized text.
              const restored = await createMemory({
                data: { text, evidence: [] },
              })
              await deleteMemories({ data: { ids: [restored.id] } })
            }, Promise.resolve())
            return null
          },
          { url: ownerModule, memoryIds: ids, discardTexts: discarded },
        )
      }
    }
  },
})

// Each run issues one real token per scope for this file. The registration
// endpoint limits clients per minute, and every criterion needs its own data.
// A failed authorization is not kept, so the next test or retry starts a new one.
type OAuthUi = Parameters<typeof mcpAccessToken>[0]
let writeToken: Promise<string> | undefined
let readToken: Promise<string> | undefined
const writeAccess = (ui: OAuthUi) => {
  writeToken ??= mcpAccessToken(ui).catch((error: unknown) => {
    writeToken = undefined
    throw error
  })
  return writeToken
}
const readAccess = (ui: OAuthUi) => {
  readToken ??= mcpAccessToken(ui, 'mcp:read').catch((error: unknown) => {
    readToken = undefined
    throw error
  })
  return readToken
}

const newInsight = () => `Layered paper and bold shapes ${randomUUID()}`

test('An agent with write access can propose a memory with evidence; it lands in the inbox.', {
  session: 'owner',
}, async ({ app, browser, screen, memories }) => {
  const token = await writeAccess({ app, browser, screen })
  const evidence = [
    await memories.createEvidence(),
    await memories.createEvidence(),
  ]
  const text = newInsight()
  const saved = await memories.propose(token, text, evidence)
  expect(saved).toMatchObject({
    text,
    evidence,
    status: 'inbox',
    origin: 'agent',
    publishedAt: null,
  })
  const inbox = expect(await memories.list('inbox')).toMatchSchema(
    z.array(memory),
  )
  expect(inbox.find(entry => entry.id === saved.id)).toEqual(saved)
})

test('Proposing a discarded or duplicate memory is rejected with a clear message.', {
  session: 'owner',
}, async ({ app, browser, screen, memories }) => {
  const token = await writeAccess({ app, browser, screen })
  await app.open('/')
  const text = newInsight()
  const saved = await memories.propose(token, text)
  const proposal = { text: text.toUpperCase().replaceAll(' ', '  ') }
  const duplicate = await callTool(app, token, 'save_memory', proposal)
  expect(duplicate.body.result?.isError).toBe(true)
  expect(duplicate.body.result?.content[0]?.text).toContain(
    'already waiting in the inbox',
  )
  expect(await memories.discard(saved.id, text)).toBe(1)
  const replacement = await memories.propose(token, newInsight())
  const edited = await memories.edit(replacement.id, proposal.text)
  expect(edited.status).toBe('inbox')
  const beforeRemoval = expect(
    toolData(await callTool(app, token, 'get_taste_profile')),
  ).toMatchSchema(profile)
  expect(beforeRemoval.notMyTaste).toContain(text)
  expect(await memories.remove(replacement.id)).toBe(1)
  const actual = expect(
    toolData(await callTool(app, token, 'get_taste_profile')),
  ).toMatchSchema(profile)
  expect(actual.notMyTaste).toContain(text)
  const discarded = await callTool(app, token, 'save_memory', proposal)
  expect(discarded.body.result?.isError).toBe(true)
  expect(discarded.body.result?.content[0]?.text).toContain(
    'owner discarded this memory',
  )
})

test('get_taste_profile returns only published memories with evidence ids, plus notMyTaste; it works with read-only access.', {
  session: 'owner',
}, async ({ app, browser, screen, memories }) => {
  const write = await writeAccess({ app, browser, screen })
  const read = await readAccess({ app, browser, screen })
  const evidence = [
    await memories.createEvidence(),
    await memories.createEvidence(),
  ]
  const approved = await memories.propose(write, newInsight(), evidence)
  const inbox = await memories.propose(write, newInsight())
  const rejected = await memories.propose(write, newInsight())
  expect(await memories.publish(approved.id)).toBe(1)
  expect(await memories.discard(rejected.id, rejected.text)).toBe(1)
  const actual = expect(
    toolData(await callTool(app, read, 'get_taste_profile')),
  ).toMatchSchema(profile)
  expect(actual.memories.find(entry => entry.id === approved.id)).toEqual({
    id: approved.id,
    text: approved.text,
    createdAt: approved.createdAt,
    evidence,
  })
  expect(
    actual.memories.some(
      entry => entry.id === inbox.id || entry.id === rejected.id,
    ),
  ).toBe(false)
  expect(actual.notMyTaste).toContain(rejected.text)

  const readProfile = async () =>
    expect(
      toolData(await callTool(app, read, 'get_taste_profile')),
    ).toMatchSchema(profile)
  const editToDiscarded = async () => {
    const discarded = await memories.propose(write, newInsight())
    expect(await memories.discard(discarded.id, discarded.text)).toBe(1)
    const replacement = await memories.propose(write, newInsight())
    const edited = await memories.edit(
      replacement.id,
      discarded.text.toUpperCase(),
    )
    expect(edited.status).toBe('inbox')
    return { discarded, edited }
  }

  const toPublish = await editToDiscarded()
  expect((await readProfile()).notMyTaste).toContain(toPublish.discarded.text)
  expect(await memories.publish(toPublish.edited.id)).toBe(1)
  const afterPublish = await readProfile()
  expect(
    afterPublish.memories.find(entry => entry.id === toPublish.edited.id),
  ).toMatchObject({ text: toPublish.edited.text })
  expect(afterPublish.notMyTaste).not.toContain(toPublish.discarded.text)
  expect(afterPublish.notMyTaste).toContain(rejected.text)

  const toDiscard = await editToDiscarded()
  const unrelated = await memories.propose(write, newInsight())
  expect(await memories.discard(unrelated.id, unrelated.text)).toBe(1)
  expect((await readProfile()).notMyTaste[0]).toBe(unrelated.text)
  expect(
    await memories.discard(toDiscard.edited.id, toDiscard.edited.text),
  ).toBe(1)
  const afterDiscard = await readProfile()
  expect(afterDiscard.notMyTaste.slice(0, 2)).toEqual([
    toDiscard.edited.text,
    unrelated.text,
  ])
  const remaining = expect(await memories.list('inbox')).toMatchSchema(
    z.array(memory),
  )
  expect(remaining.some(entry => entry.id === toDiscard.edited.id)).toBe(false)

  const publishedEdit = await memories.edit(
    approved.id,
    unrelated.text.toUpperCase(),
  )
  expect(publishedEdit.status).toBe('published')
  const afterEdit = await readProfile()
  expect(
    afterEdit.memories.find(entry => entry.id === approved.id),
  ).toMatchObject({ text: publishedEdit.text, evidence: [] })
  expect(afterEdit.notMyTaste).not.toContain(unrelated.text)

  const manual = await memories.create(toDiscard.discarded.text)
  expect(manual).toMatchObject({ status: 'published', origin: 'manual' })
  const afterCreate = await readProfile()
  expect(
    afterCreate.memories.find(entry => entry.id === manual.id),
  ).toMatchObject({ text: manual.text })
  expect(afterCreate.notMyTaste).not.toContain(toDiscard.edited.text)
})

test('Deleting an item removes it from memory evidence without deleting the memory.', {
  session: 'owner',
}, async ({ app, browser, screen, memories, ownedPaths }) => {
  const token = await writeAccess({ app, browser, screen })
  const removed = await memories.createEvidence()
  const kept = await memories.createEvidence()
  const saved = await memories.propose(token, newInsight(), [removed, kept])
  expect(await memories.publish(saved.id)).toBe(1)
  const before = expect(
    toolData(await callTool(app, token, 'get_taste_profile')),
  ).toMatchSchema(profile)
  expect(
    before.memories.find(entry => entry.id === saved.id)?.evidence,
  ).toEqual([removed, kept])
  const path = `/items/${removed}`
  await browser.goto(new URL(path, app.baseUrl).href, {
    waitUntil: 'networkidle',
  })
  await waitForItemInteractivity(browser)
  await screen.getByRole('button', 'Delete item').tap()
  await screen.getByRole('button', 'Delete permanently').tap()
  await screen.getByRole('button', 'Add item').waitFor()
  await app.open(path)
  await expect(screen.getByRole('heading', 'Item not found')).toBeVisible()
  ownedPaths.splice(ownedPaths.indexOf(path), 1)
  const after = expect(
    toolData(await callTool(app, token, 'get_taste_profile')),
  ).toMatchSchema(profile)
  expect(after.memories.find(entry => entry.id === saved.id)).toEqual({
    id: saved.id,
    text: saved.text,
    createdAt: saved.createdAt,
    evidence: [kept],
  })
})

test('Guidance (instructions, prompts, skill) mentions both tools and when to use them.', {
  session: 'owner',
}, async ({ app, browser, screen }) => {
  const token = await writeAccess({ app, browser, screen })
  const initialization = await callMcp(app, token, 'initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'Taste memory verifier', version: '1' },
  })
  expect(initialization.status).toBe(200)
  const {
    result: { instructions },
  } = expect(initialization.body).toMatchSchema(
    z.object({ result: z.object({ instructions: z.string() }) }),
  )
  expect(instructions).toContain('call get_taste_profile before curating')
  expect(instructions).toMatch(instructionEvidence)
  const prompts = [
    ['curate_likes', {}],
    ['save_url', { url: 'https://example.com/design' }],
  ] as const
  await Promise.all(
    prompts.map(async ([name, args]) => {
      const prompt = await callMcp(app, token, 'prompts/get', {
        name,
        arguments: args,
      })
      expect(prompt.status).toBe(200)
      const {
        result: { messages },
      } = expect(prompt.body).toMatchSchema(
        z.object({
          result: z.object({
            messages: z.array(
              z.object({ content: z.object({ text: z.string() }) }),
            ),
          }),
        }),
      )
      expect(messages[0]?.content.text).toContain(
        'Call get_taste_profile to learn my taste',
      )
      expect(messages[0]?.content.text).toContain(
        'backed by at least 2 saved items, propose it with save_memory, citing those items as evidence',
      )
    }),
  )
  const skill = await readFile('skills/taste/SKILL.md', 'utf8')
  expect(skill).toContain('**Before curating**, call `get_taste_profile`')
  expect(skill).toMatch(skillEvidence)
})

test('Tests for the repository, both tools, scopes and the guidance.', {
  session: 'owner',
}, async ({ app, browser, screen }) => {
  const write = await writeAccess({ app, browser, screen })
  const read = await readAccess({ app, browser, screen })
  const tools = z.object({
    result: z.object({ tools: z.array(z.object({ name: z.string() })) }),
  })
  const names = async (token: string) => {
    const { body, status } = await callMcp(app, token, 'tools/list')
    expect(status).toBe(200)
    return expect(body)
      .toMatchSchema(tools)
      .result.tools.map(tool => tool.name)
  }
  expect(await names(write)).toEqual(
    expect.arrayContaining(['get_taste_profile', 'save_memory']),
  )
  expect(await names(read)).toContain('get_taste_profile')
  expect(await names(read)).not.toContain('save_memory')
  const denied = await callMcp(app, read, 'tools/call', {
    name: 'save_memory',
    arguments: { text: newInsight() },
  })
  expect(denied.status).toBe(200)
  const denial = expect(denied.body).toMatchSchema(
    z.object({ error: z.object({ message: z.string() }) }),
  )
  expect(denial.error.message).toContain('save_memory')

  await app.open('/')
  const unauthorized = await browser.evaluate(async url => {
    const { publishMemories }: OwnerFunctions = await import(url)
    const observed: { status: number | null } = { status: null }
    try {
      await publishMemories({
        data: { ids: ['memory-without-owner-session'] },
        fetch: async (input, init) => {
          const response = await fetch(input, { ...init, credentials: 'omit' })
          observed.status = response.status
          return response
        },
      })
    } catch (error) {
      if (observed.status !== 401) {
        throw error
      }
    }
    return observed.status
  }, ownerModule)
  expect(unauthorized).toBe(401)
})
