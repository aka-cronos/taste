import { test as webTest } from '@e2e-dev/web'
import type { Screen } from 'e2e'
import type config from '../../e2e.config'
import type { InboxAccess } from './inbox-lock'
import { acquireInbox } from './inbox-lock'

/** The web `test`, with the config's services typed. */
export const test = webTest.extend<object, object, typeof config>({})

const inboxTest = (access: InboxAccess) =>
  test.extend<{ inboxAccess: undefined }>({
    inboxAccess: [
      async ({ services }, use) => {
        const release = await acquireInbox(services.inboxLock.port, access)
        try {
          await use(undefined)
        } finally {
          release()
        }
      },
      { auto: true },
    ],
  })

/**
 * A test that moves items into or out of the inbox, its cleanup included.
 * Runs beside other writers, never beside an `inboxCountTest`. Extend it with
 * the fixtures that clean up: they tear down before the inbox is released.
 */
export const inboxWriterTest = inboxTest('shared')

/**
 * A test that asserts how many items the inbox holds. The count is global to
 * the run's database, so the test has the inbox to itself.
 */
export const inboxCountTest = inboxTest('exclusive')

const INBOX_LINK = /^Inbox, \d+ items?$/u
const COUNT = /\d+/u

const headerInboxLink = (screen: Screen, name: RegExp | string) =>
  screen.getByRole('banner').getByRole('link', name)

/** Reads the inbox count the header shows. */
export const readInboxCount = async (screen: Screen) => {
  const name = await headerInboxLink(screen, INBOX_LINK).getAttribute(
    'aria-label',
  )
  const count = name?.match(COUNT)?.[0]
  if (count === undefined) {
    throw new Error('The header inbox link has no count')
  }
  return Number(count)
}

/** The header's inbox link when it shows exactly `count`. */
export const inboxLinkWithCount = (screen: Screen, count: number) =>
  headerInboxLink(screen, `Inbox, ${count} ${count === 1 ? 'item' : 'items'}`)
