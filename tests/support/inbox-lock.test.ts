// @vitest-environment node
import { setTimeout } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { InboxAccess } from './inbox-lock'
import { acquireInbox, inboxLock } from './inbox-lock'

let service: ReturnType<typeof inboxLock.start>
let port: number
let granted: string[]

beforeEach(async () => {
  service = inboxLock.start({ signal: new AbortController().signal })
  const started = await service.next()
  if (started.done) {
    throw new Error('The inbox lock did not start')
  }
  ;({ port } = started.value)
  granted = []
})

afterEach(async () => {
  await service.next()
})

// Requests access and lets the lock settle, so arrival order is fixed.
const request = async (name: string, access: InboxAccess) => {
  const lease = acquireInbox(port, access).then(release => {
    granted.push(name)
    return release
  })
  // A lease still queued when the lock stops rejects; that is not under test.
  lease.catch(() => undefined)
  await setTimeout(50)
  return { release: async () => (await lease)() }
}

test('writers overlap and a count waits for all of them', async () => {
  const first = await request('writer 1', 'shared')
  const second = await request('writer 2', 'shared')
  const count = await request('count', 'exclusive')
  expect(granted).toEqual(['writer 1', 'writer 2'])

  await first.release()
  await setTimeout(50)
  expect(granted).toEqual(['writer 1', 'writer 2'])

  await second.release()
  await expect.poll(() => granted).toEqual(['writer 1', 'writer 2', 'count'])
  await count.release()
})

test('a waiting count holds back later writers and other counts', async () => {
  const writer = await request('writer 1', 'shared')
  const first = await request('count 1', 'exclusive')
  const second = await request('count 2', 'exclusive')
  await request('writer 2', 'shared')
  expect(granted).toEqual(['writer 1'])

  await writer.release()
  await expect.poll(() => granted).toEqual(['writer 1', 'count 1'])
  await first.release()
  await expect.poll(() => granted).toEqual(['writer 1', 'count 1', 'count 2'])
  await second.release()
  await expect
    .poll(() => granted)
    .toEqual(['writer 1', 'count 1', 'count 2', 'writer 2'])
})
