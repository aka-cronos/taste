import { act, fireEvent, render, screen } from '@testing-library/react'
import { Profiler, useState } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { lazyPanel } from '@/components/lazy-panel'

function Panel({ label }: { label: string }) {
  const [count, setCount] = useState(0)
  return (
    <button onClick={() => setCount(count + 1)} type='button'>
      {label} {count}
    </button>
  )
}

/** A panel whose code arrives when `arrive` runs. */
function setup() {
  let arrive: () => void = () => undefined
  const load = vi.fn(
    () =>
      new Promise<typeof Panel>(resolve => {
        arrive = () => resolve(Panel)
      }),
  )
  return {
    arrive: () => act(async () => arrive()),
    LazyPanel: lazyPanel(load),
    load,
  }
}

const panel = () => screen.queryByRole('button')?.textContent

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('loads once the page is idle and keeps its state from then on', async () => {
  const { arrive, LazyPanel, load } = setup()
  const { rerender } = render(<LazyPanel label='Panel' />)
  expect(load).not.toHaveBeenCalled()
  act(() => vi.runAllTimers())
  expect(load).toHaveBeenCalledOnce()
  await arrive()
  fireEvent.click(screen.getByRole('button'))
  rerender(<LazyPanel label='Panel' needed />)
  rerender(<LazyPanel label='Panel' needed={false} />)
  expect(panel()).toBe('Panel 1')
  expect(load).toHaveBeenCalledOnce()
})

it('waits for the page to finish loading before it counts as idle', () => {
  const readyState = vi.spyOn(document, 'readyState', 'get')
  readyState.mockReturnValue('interactive')
  const { LazyPanel, load } = setup()
  render(<LazyPanel label='Panel' />)
  act(() => vi.runAllTimers())
  expect(load).not.toHaveBeenCalled()
  fireEvent(window, new Event('load'))
  act(() => vi.runAllTimers())
  expect(load).toHaveBeenCalledOnce()
})

it('loads at once when needed, and once for every caller', async () => {
  const { arrive, LazyPanel, load } = setup()
  LazyPanel.preload()
  render(<LazyPanel label='Panel' needed />)
  act(() => vi.runAllTimers())
  expect(load).toHaveBeenCalledOnce()
  expect(panel()).toBeUndefined()
  await arrive()
  expect(panel()).toBe('Panel 0')
})

it('hydrates without a mismatch after its code has loaded', async () => {
  const { arrive, LazyPanel } = setup()
  LazyPanel.preload()
  await arrive()
  const container = document.createElement('div')
  container.innerHTML = renderToString(<LazyPanel label='Panel' needed />)
  expect(container.innerHTML).toBe('')
  document.body.appendChild(container)
  const onRecoverableError = vi.fn()
  const root = await act(async () =>
    hydrateRoot(container, <LazyPanel label='Panel' needed />, {
      onRecoverableError,
    }),
  )
  expect(onRecoverableError).not.toHaveBeenCalled()
  expect(panel()).toBe('Panel 0')
  act(() => root.unmount())
  container.remove()
})

it('never starts the import on the server', async () => {
  const { LazyPanel, load } = setup()
  vi.stubGlobal('window', undefined)
  await LazyPanel.preload()
  vi.unstubAllGlobals()
  expect(load).not.toHaveBeenCalled()
})

it('says so when a needed panel cannot load, and tries again', async () => {
  const load = vi
    .fn<() => Promise<typeof Panel>>()
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValue(Panel)
  const LazyPanel = lazyPanel(load)
  const { rerender } = render(<LazyPanel label='Panel' />)
  // A failure nobody is waiting for stays quiet.
  await act(async () => LazyPanel.preload())
  expect(screen.queryByRole('alert')).toBeNull()
  load.mockRejectedValueOnce(new Error('Offline'))
  await act(async () => rerender(<LazyPanel label='Panel' needed />))
  expect(screen.getByRole('alert').textContent).toContain('Could not open')
  rerender(<LazyPanel label='Panel' />)
  expect(screen.queryByRole('alert')).toBeNull()
  await act(async () => rerender(<LazyPanel label='Panel' needed />))
  expect(panel()).toBe('Panel 0')
})

it('stays quiet while it retries after a failure', async () => {
  let settle: { reject: (error: Error) => void } | undefined
  const LazyPanel = lazyPanel(
    () =>
      new Promise<typeof Panel>((_resolve, reject) => {
        settle = { reject }
      }),
  )
  const fail = () => act(async () => settle?.reject(new Error('Offline')))
  // Every commit counts, also one that an effect replaces right away.
  const alerts: boolean[] = []
  const watch = () => alerts.push(screen.queryByRole('alert') !== null)
  const ui = (needed: boolean) => (
    <Profiler id='panel' onRender={watch}>
      <LazyPanel label='Panel' needed={needed} />
    </Profiler>
  )
  const { rerender } = render(ui(false))
  LazyPanel.preload()
  await fail()
  rerender(ui(true))
  expect(alerts).not.toContain(true)
  await fail()
  expect(screen.getByRole('alert')).toBeTruthy()
  // Closing and opening it again starts over.
  rerender(ui(false))
  alerts.length = 0
  rerender(ui(true))
  expect(alerts).not.toContain(true)
  expect(screen.queryByRole('alert')).toBeNull()
  await fail()
  expect(screen.getByRole('alert')).toBeTruthy()
})
