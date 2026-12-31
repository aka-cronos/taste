import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { forgetDiscarded } from '@/lib/items/inbox-server'
import type { DiscardEntry } from '@/lib/items/store'
import { deferred, elementOf } from '@/test/dom'
import { hydrateWithRouter, renderWithRouter } from '@/test/router'
import { DiscardedView } from './discarded-view'

vi.mock('@/lib/items/inbox-server', () => ({ forgetDiscarded: vi.fn() }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(forgetDiscarded).mockResolvedValue(true)
})
afterEach(() => {
  vi.unstubAllEnvs()
})

const NOTHING_DISCARDED = /Nothing discarded/u

const entries: DiscardEntry[] = [
  {
    discardedAt: Date.UTC(2026, 10, 12, 12),
    id: 2,
    sourceHost: 'example.com',
    sourceUrl: 'https://www.example.com/post',
    title: 'A post',
  },
  {
    discardedAt: Date.UTC(2026, 9, 1, 12),
    id: 1,
    sourceHost: null,
    sourceUrl: null,
    title: null,
  },
]

async function open() {
  await renderWithRouter(
    <DiscardedView count={entries.length} entries={entries} />,
  )
  return forgetDiscarded
}

it('lists each discarded entry with its source and date', async () => {
  await open()
  const [post, upload] = within(
    screen.getByRole('list', { name: 'Discarded items' }),
  ).getAllByRole('listitem')
  expect(post?.textContent).toContain('A post')
  expect(
    within(elementOf(HTMLElement, post))
      .getByRole('link', { name: 'example.com' })
      .getAttribute('href'),
  ).toBe('https://www.example.com/post')
  expect(post?.textContent).toContain('Nov 12, 2026')
  expect(upload?.textContent).toContain('Untitled image')
  expect(upload?.textContent).toContain('Uploaded image')
  expect(
    screen
      .getByRole('link', { name: 'Discarded' })
      .getAttribute('aria-current'),
  ).toBe('page')
})

it('opens a source in a new tab without vouching for it', async () => {
  await open()
  const source = screen.getByRole('link', { name: 'example.com' })
  expect(source.getAttribute('target')).toBe('_blank')
  expect(source.getAttribute('rel')).toBe('noopener noreferrer nofollow')
})

it("shows evening dates in the viewer's time zone after hydrating", async () => {
  const consoleError = vi.spyOn(console, 'error')
  const evening: DiscardEntry = {
    discardedAt: Date.UTC(2026, 11, 25, 2),
    id: 3,
    sourceHost: null,
    sourceUrl: null,
    title: 'An evening post',
  }
  vi.stubEnv('TZ', 'UTC')
  const { errors } = await hydrateWithRouter(
    <DiscardedView count={1} entries={[evening]} />,
    html => {
      // The server cannot know the local day, so it must not show one.
      expect(
        Array.from(html.querySelectorAll('time'), time => [
          time.dateTime,
          time.textContent,
        ]),
      ).toEqual([['2026-12-25T02:00:00.000Z', '']])
      vi.stubEnv('TZ', 'America/Monterrey')
    },
  )

  expect(screen.getByText('Dec 24, 2026').getAttribute('datetime')).toBe(
    '2026-12-25T02:00:00.000Z',
  )
  expect(errors).toEqual([])
  expect(consoleError).not.toHaveBeenCalled()
})

it('forgets an entry', async () => {
  const onForget = await open()
  fireEvent.click(screen.getByRole('button', { name: 'Forget A post' }))
  await waitFor(() =>
    expect(onForget).toHaveBeenCalledWith({ data: { id: 2 } }),
  )
})

it.each([
  [true, 'Forgot 1 item. Agents can save it again.'],
  [false, 'Forgot 0 items. Agents can save it again.'],
] as const)(
  'reports whether a discarded entry was actually forgotten (%s)',
  async (forgotten, message) => {
    const success = vi.spyOn(toast, 'success')
    vi.mocked(forgetDiscarded).mockResolvedValueOnce(forgotten)
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Forget A post' }))
    await waitFor(() => expect(success).toHaveBeenCalledWith(message))
  },
)

it('reports a failed forget', async () => {
  vi.mocked(forgetDiscarded).mockRejectedValueOnce(new Error('offline'))
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Forget A post' }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Could not forget it. Please try again.',
  )
})

it('counts what is remembered in the shared header', async () => {
  await open()
  const header = within(screen.getByRole('banner'))
  expect(header.getByRole('heading', { name: 'Discarded' })).toBeTruthy()
  expect(header.getByText('2 items remembered.')).toBeTruthy()
})

it('counts every entry, not only the listed ones', async () => {
  await renderWithRouter(<DiscardedView count={250} entries={entries} />)
  expect(screen.getByText('250 items remembered.')).toBeTruthy()
})

it('counts a single entry in the singular', async () => {
  await renderWithRouter(
    <DiscardedView count={1} entries={entries.slice(0, 1)} />,
  )
  expect(screen.getByText('1 item remembered.')).toBeTruthy()
})

it('explains an empty list', async () => {
  await renderWithRouter(<DiscardedView count={0} entries={[]} />)
  expect(screen.getByText(NOTHING_DISCARDED)).toBeTruthy()
  expect(
    screen.getByText('What you discard from the inbox shows up here.'),
  ).toBeTruthy()
  expect(screen.getByText('Nothing to forget.')).toBeTruthy()
  expect(screen.queryByRole('list', { name: 'Discarded items' })).toBeNull()
})

it('disables every forget button while a request is pending and permits retry afterward', async () => {
  let finish!: (forgotten: boolean) => void
  vi.mocked(forgetDiscarded).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  await open()
  const forget = screen.getByRole('button', { name: 'Forget A post' })
  fireEvent.click(forget)
  fireEvent.click(screen.getByRole('button', { name: 'Forget Untitled image' }))
  await waitFor(() => expect(forget.textContent).toBe('Forgetting…'))
  expect(forget.hasAttribute('disabled')).toBe(true)
  expect(forgetDiscarded).toHaveBeenCalledOnce()
  finish(true)
  await waitFor(() => expect(forget.hasAttribute('disabled')).toBe(false))
})

/** The view, and a button that opens it anew. */
function Reopenable() {
  const [visit, setVisit] = useState(1)
  return (
    <>
      <button onClick={() => setVisit(visit + 1)} type='button'>
        Come back
      </button>
      <DiscardedView count={entries.length} entries={entries} key={visit} />
    </>
  )
}

it('forgets another entry after coming back while the first refresh still runs', async () => {
  const refresh = deferred()
  const refreshed = vi.fn(() => refresh.promise)
  await renderWithRouter(<Reopenable />, client => {
    vi.spyOn(client, 'invalidateQueries').mockImplementation(refreshed)
    return Promise.resolve()
  })
  fireEvent.click(screen.getByRole('button', { name: 'Forget A post' }))
  await waitFor(() => expect(refreshed).toHaveBeenCalledOnce())

  fireEvent.click(screen.getByRole('button', { name: 'Come back' }))
  fireEvent.click(screen.getByRole('button', { name: 'Forget Untitled image' }))
  await waitFor(() =>
    expect(forgetDiscarded).toHaveBeenLastCalledWith({ data: { id: 1 } }),
  )
  await act(() => refresh.resolve())
})
