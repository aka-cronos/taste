import { act, render, screen, within } from '@testing-library/react'
import { toast as sonnerToast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from '@/components/copy-text'
import { LazyToaster } from '@/components/lazy-toaster'
import { deferred, stubClipboard } from '@/test/dom'

const TOASTER = '@/components/ui/sonner'
const LOAD_FAILURE = 'Part of this page could not load.'

it('shows a toast that comes before the toaster has loaded', async () => {
  stubClipboard()
  render(<LazyToaster />)
  expect(document.querySelector('[data-sonner-toaster]')).toBeNull()
  await copyText('https://taste.example/items/one', 'link')
  expect(await screen.findByText('Link copied.')).toBeTruthy()
})

describe('when the toaster cannot load', () => {
  afterEach(() => {
    // Sonner is one module for every test, and replays what it still holds.
    sonnerToast.dismiss()
    vi.useRealTimers()
    vi.doUnmock(TOASTER)
    vi.resetModules()
  })

  // Like a dropped connection, or code that a new deploy has replaced.
  function block() {
    vi.doMock(TOASTER, () => {
      throw new Error('Offline')
    })
    vi.resetModules()
  }

  /** The connection is back; the modules in use stay as they are. */
  function unblock() {
    vi.doUnmock(TOASTER)
  }

  /** The next download stays on its way until this is called. */
  function hold(onArrival: () => void = () => undefined) {
    const { promise, resolve } = deferred()
    vi.doMock(TOASTER, async () => {
      await promise
      const ui = await vi.importActual(TOASTER)
      onArrival()
      return ui
    })
    return resolve
  }

  /** The page of a visitor, or of the owner, with the toaster blocked. */
  async function setup(owner = false) {
    block()
    stubClipboard()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    // jsdom has no idle callback, so the page goes idle on a timer.
    const { LazyToaster: Lazy, showToast } = await import(
      '@/components/lazy-toaster'
    )
    const { ReloadNotices: Notices } = await import(
      '@/components/reload-notice'
    )
    const { copyText: copy } = await import('@/components/copy-text')
    const { toast } = await import('sonner')
    const ui = (signedIn: boolean) => (
      <>
        <Lazy signedIn={signedIn} />
        <Notices />
      </>
    )
    const { rerender } = render(ui(owner))
    const settle = () => act(() => vi.advanceTimersByTimeAsync(0))
    await settle()
    return {
      /** Signs in or out without waiting for what follows from it. */
      change: (signedIn: boolean) => act(() => rerender(ui(signedIn))),
      copy: (what: string) =>
        act(() => copy('https://taste.example/items/one', what)),
      goIdle: () => act(() => vi.advanceTimersByTimeAsync(300)),
      settle,
      showToast,
      signIn: () => act(async () => rerender(ui(true))),
      signOut: () => act(async () => rerender(ui(false))),
      toast,
      wait: (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms)),
    }
  }

  const notice = () =>
    screen.queryByRole('alert')?.textContent?.replace('Reload', '') ?? null
  const toaster = () => document.querySelector('section[aria-label^="Notif"]')

  it.each([
    ['worked', () => Promise.resolve(), 'Link copied.'],
    [
      'failed',
      () => Promise.reject(new Error('Denied')),
      'Could not copy the link.',
    ],
  ])(
    'still says that copying %s, and offers a reload',
    async (_case, write, said) => {
      const { copy } = await setup()
      stubClipboard(vi.fn(write))
      await copy('link')
      const alert = screen.getByRole('alert')
      expect(alert.textContent).toContain(`${said} ${LOAD_FAILURE}`)
      expect(within(alert).getByRole('button', { name: 'Reload' })).toBeTruthy()
    },
  )

  it('tells who needs it, as nobody would see what an action did', async () => {
    await setup(true)
    expect(notice()).toBe(LOAD_FAILURE)
  })

  it('leaves others alone until there is something to say', async () => {
    const { goIdle } = await setup()
    await goIdle()
    expect(notice()).toBeNull()
  })

  it('takes the message back once the toaster loads by itself', async () => {
    const { copy, goIdle } = await setup()
    await copy('link')
    expect(notice()).toContain('Link copied.')
    unblock()
    await goIdle()
    await vi.waitFor(() => expect(toaster()).toBeTruthy())
    expect(notice()).toBeNull()
  })

  it('keeps the message up while the page tries again by itself', async () => {
    const { copy, goIdle } = await setup()
    await copy('link')
    await goIdle()
    expect(notice()).toContain('Link copied.')
  })

  it('replaces the message with the next one', async () => {
    const { copy } = await setup()
    await copy('link')
    await copy('command')
    expect(notice()).toBe(`Command copied. ${LOAD_FAILURE}`)
    unblock()
    await copy('MCP URL')
    expect(notice()).toBeNull()
    expect(
      await vi.waitFor(() => screen.getByText('MCP URL copied.')),
    ).toBeTruthy()
    expect(screen.queryByText('Command copied.')).toBeNull()
  })

  it('stops repeating the message after a while', async () => {
    const { copy, signIn, wait } = await setup()
    await copy('link')
    await wait(9000)
    expect(notice()).toContain('Link copied.')
    await wait(1500)
    expect(notice()).toBeNull()
    // The owner still learns that there are no toasts.
    await signIn()
    await copy('MCP URL')
    await wait(10_500)
    expect(notice()).toBe(LOAD_FAILURE)
  })

  it('drops the message when the owner signs out', async () => {
    const { copy, signOut } = await setup(true)
    await copy('MCP URL')
    expect(notice()).toContain('MCP URL copied.')
    await signOut()
    expect(notice()).toBeNull()
  })

  it.each([
    ['fails', () => undefined],
    ['arrives', unblock],
  ])(
    'says nothing of the owner when the toaster %s after they sign out',
    async (_case, change) => {
      const { settle, showToast, signOut, wait } = await setup(true)
      change()
      let shown: Promise<void> | undefined
      act(() => {
        shown = showToast('success', 'MCP URL copied.')
      })
      await signOut()
      await act(async () => shown)
      await settle()
      await wait(500)
      expect(notice()).toBeNull()
      expect(screen.queryByText('MCP URL copied.')).toBeNull()
    },
  )

  it('never shows a visitor the toasts the owner missed', async () => {
    const { copy, signOut, toast, wait } = await setup(true)
    toast.success('Item updated.')
    await signOut()
    unblock()
    await copy('link')
    await wait(100)
    expect(screen.getByText('Link copied.')).toBeTruthy()
    expect(screen.queryByText('Item updated.')).toBeNull()
  })

  // The steps that are left between the toaster's arrival and its first toast.
  it.each([0, 1, 2, 4, 8, 12, 16, 32])(
    'keeps the owner’s toasts from a visitor when it arrives %i steps before they sign out',
    async steps => {
      const { change, goIdle, showToast, toast } = await setup(true)
      toast.success('Item updated.')
      const { promise: left, resolve } = deferred()
      const arrive = hold(async () => {
        for (let step = 0; step < steps; step += 1) {
          // biome-ignore lint/performance/noAwaitInLoops: counts microtasks
          await Promise.resolve()
        }
        change(false)
        showToast('success', 'Link copied.')
        resolve()
      })
      await goIdle()
      arrive()
      await left
      await vi.waitFor(() => screen.getByText('Link copied.'))
      expect(screen.queryByText('Item updated.')).toBeNull()
    },
  )

  it.each([
    ['a visitor', false],
    ['another session', true],
  ])(
    'shows the toasts of an owner who signs in after %s',
    async (_case, owner) => {
      const { change, goIdle, signOut, toast } = await setup(owner)
      const arrive = hold()
      await goIdle()
      if (owner) {
        toast.success('Item updated.')
        await signOut()
      }
      change(true)
      toast.success('Collection created.')
      arrive()
      await vi.waitFor(() => screen.getByText('Collection created.'))
      expect(screen.queryByText('Item updated.')).toBeNull()
    },
  )

  it('tries again on sign-in, also with a message on screen', async () => {
    const { copy, goIdle, signIn } = await setup()
    await goIdle()
    await copy('link')
    unblock()
    await signIn()
    await vi.waitFor(() => expect(toaster()).toBeTruthy())
    expect(notice()).toBeNull()
  })
})
