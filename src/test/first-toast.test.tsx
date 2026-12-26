import { act, render, screen, within } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { copyText } from '@/components/copy-text'
import { LazyToaster } from '@/components/lazy-toaster'
import { stubClipboard } from '@/test/dom'

it('shows a toast that comes before the toaster has loaded', async () => {
  stubClipboard()
  render(<LazyToaster />)
  expect(document.querySelector('[data-sonner-toaster]')).toBeNull()
  await copyText('https://taste.example/items/one', 'link')
  expect(await screen.findByText('Link copied.')).toBeTruthy()
})

describe('when the toaster cannot load', () => {
  // Like a dropped connection, or code that a new deploy has replaced.
  async function setup() {
    vi.resetModules()
    vi.doMock('@/components/ui/sonner', () => {
      throw new Error('Offline')
    })
    onTestFinished(() => {
      vi.doUnmock('@/components/ui/sonner')
      vi.resetModules()
    })
    const lazy = await import('@/components/lazy-toaster')
    const { copyText: copy } = await import('@/components/copy-text')
    return { copy, Lazy: lazy.LazyToaster }
  }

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
      const { copy, Lazy } = await setup()
      stubClipboard(vi.fn(write))
      render(<Lazy />)
      await act(() => copy('https://taste.example/items/one', 'link'))
      const alert = screen.getByRole('alert')
      expect(alert.textContent).toContain(said)
      expect(within(alert).getByRole('button', { name: 'Reload' })).toBeTruthy()
    },
  )

  it('tells who needs it, as nobody would see what an action did', async () => {
    const { Lazy } = await setup()
    render(<Lazy needed />)
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Part of this page could not load.',
    )
  })

  it('leaves others alone until there is something to say', async () => {
    const { Lazy } = await setup()
    vi.useFakeTimers()
    render(<Lazy />)
    await act(() => vi.runAllTimersAsync())
    vi.useRealTimers()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
