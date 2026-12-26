import { act, fireEvent, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { MediaClip } from '@/components/media-clip'
import type { ItemFile } from '@/lib/items/model'
import { elementOf } from '@/test/dom'
import { stubPlayback } from '@/test/playback'
import { renderWithRouter } from '@/test/router'
import { DESKTOP_WIDTH, setViewport } from '@/test/viewport'

const clip: ItemFile = {
  height: 720,
  kind: 'video',
  url: '/media/k/clip',
  width: 960,
}
const theClip = () =>
  elementOf(HTMLVideoElement, document.querySelector('video'))
const toggle = (action: 'Pause' | 'Play') =>
  screen.getByRole('button', { name: `${action} Walkthrough` })
const playIcon = () => document.querySelector('svg')

let show: ReturnType<typeof stubPlayback>['show']
beforeEach(() => {
  ;({ show } = stubPlayback())
})

const reduceMotion = (reducedMotion: boolean) =>
  act(() => setViewport(DESKTOP_WIDTH, { reducedMotion }))

const render = () =>
  renderWithRouter(<MediaClip clip={clip} label='Walkthrough' />)

it('asks for nothing in the HTML, where a hidden layout may repeat it', () => {
  const html = document.createElement('div')
  html.innerHTML = renderToString(<MediaClip clip={clip} label='Walkthrough' />)
  const video = elementOf(HTMLVideoElement, html.querySelector('video'))
  expect(video.preload).toBe('none')
  expect(video.autoplay).toBe(false)
  expect(video.controls).toBe(false)
  expect(video.loop).toBe(true)
  expect(video.hasAttribute('muted')).toBe(true)
  expect(video.hasAttribute('playsinline')).toBe(true)
  expect(video.parentElement?.style.getPropertyValue('--image-ratio')).toBe(
    String(960 / 720),
  )
})

it('waits for the page to load before it plays', async () => {
  const waiting: (() => void)[] = []
  vi.stubGlobal('requestIdleCallback', (task: () => void) => waiting.push(task))
  await render()
  show(theClip())
  expect(theClip().paused).toBe(true)
  act(() => {
    for (const task of waiting) {
      task()
    }
  })
  show(theClip())
  expect(theClip().paused).toBe(false)
})

it('plays muted while it is in view only', async () => {
  await render()
  expect(theClip().paused).toBe(true)
  show(theClip())
  expect(theClip().paused).toBe(false)
  expect(theClip().muted).toBe(true)
  show(theClip(), false)
  expect(theClip().paused).toBe(true)
  show(theClip())
  expect(theClip().paused).toBe(false)
})

it('has nothing over it while it plays, and a play icon once paused', async () => {
  await render()
  expect(playIcon()).toBeNull()
  show(theClip())
  expect(theClip().controls).toBe(false)
  expect(playIcon()).toBeNull()
  fireEvent.click(toggle('Pause'))
  expect(theClip().paused).toBe(true)
  expect(playIcon()?.getAttribute('aria-hidden')).toBe('true')
  // The mark of videos on other sites means something else.
  expect(document.querySelector('[data-play-mark]')).toBeNull()
  fireEvent.click(toggle('Play'))
  expect(theClip().paused).toBe(false)
  expect(playIcon()).toBeNull()
  expect(toggle('Pause')).toBeTruthy()
})

it('shows no play icon when it pauses out of view', async () => {
  await render()
  show(theClip())
  show(theClip(), false)
  expect(theClip().paused).toBe(true)
  expect(playIcon()).toBeNull()
})

it('is no control where what is around it names it', async () => {
  await renderWithRouter(<MediaClip clip={clip} />)
  setViewport(DESKTOP_WIDTH, { reducedMotion: true })
  show(theClip())
  expect(screen.queryByRole('button')).toBeNull()
  expect(playIcon()).toBeNull()
})

it('does not start once the viewer pauses it before it loads', async () => {
  await render()
  fireEvent.click(toggle('Pause'))
  show(theClip())
  expect(theClip().paused).toBe(true)
  expect(theClip().preload).toBe('metadata')
  fireEvent.click(toggle('Play'))
  expect(theClip().paused).toBe(false)
})

it('offers to play again when something else pauses it', async () => {
  await render()
  show(theClip())
  act(() => theClip().pause())
  expect(playIcon()).toBeTruthy()
  fireEvent.click(toggle('Play'))
  expect(theClip().paused).toBe(false)
})

it('stays paused once the viewer pauses it, until they play it again', async () => {
  await render()
  show(theClip())
  fireEvent.click(toggle('Pause'))
  show(theClip(), false)
  show(theClip())
  expect(theClip().paused).toBe(true)
  fireEvent.click(toggle('Play'))
  show(theClip(), false)
  show(theClip())
  expect(theClip().paused).toBe(false)
})

it('plays again after the phone pauses it in the background', async () => {
  await render()
  show(theClip())
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  theClip().pause()
  hidden.mockRestore()
  fireEvent(document, new Event('visibilitychange'))
  expect(theClip().paused).toBe(false)
})

it('stays on its first frame with reduced motion', async () => {
  setViewport(DESKTOP_WIDTH, { reducedMotion: true })
  await render()
  expect(theClip().preload).toBe('none')
  show(theClip())
  expect(theClip().paused).toBe(true)
  expect(theClip().preload).toBe('metadata')
  expect(toggle('Play').contains(playIcon())).toBe(true)
})

it('goes back to its first frame when reduced motion turns on, and plays again when it turns off', async () => {
  await render()
  show(theClip())
  theClip().currentTime = 1
  reduceMotion(true)
  show(theClip())
  expect(theClip().paused).toBe(true)
  expect(theClip().currentTime).toBeLessThan(0.01)
  expect(playIcon()).toBeTruthy()
  reduceMotion(false)
  show(theClip())
  expect(theClip().paused).toBe(false)
  expect(playIcon()).toBeNull()
})

it('goes back to its first frame out of view too', async () => {
  await render()
  show(theClip())
  theClip().currentTime = 1
  show(theClip(), false)
  reduceMotion(true)
  expect(theClip().currentTime).toBeLessThan(0.01)
})

it('lets the viewer play it with reduced motion', async () => {
  await render()
  show(theClip())
  reduceMotion(true)
  fireEvent.click(toggle('Play'))
  theClip().currentTime = 1
  fireEvent(document, new Event('visibilitychange'))
  show(theClip())
  expect(theClip().paused).toBe(false)
  expect(theClip().currentTime).toBe(1)
  expect(playIcon()).toBeNull()
})

it('leaves a clip the viewer paused where it is when reduced motion changes', async () => {
  await render()
  show(theClip())
  theClip().currentTime = 1
  fireEvent.click(toggle('Pause'))
  reduceMotion(true)
  show(theClip())
  reduceMotion(false)
  show(theClip())
  expect(theClip().paused).toBe(true)
  expect(theClip().currentTime).toBe(1)
})

it('shows its first frame where the browser refuses to play it, until a tap', async () => {
  vi.mocked(window.HTMLMediaElement.prototype.play).mockRejectedValueOnce(
    new DOMException('Low power mode', 'NotAllowedError'),
  )
  await render()
  show(theClip())
  await act(() => Promise.resolve())
  expect(theClip().preload).toBe('metadata')
  expect(playIcon()).toBeTruthy()
  fireEvent.click(toggle('Play'))
  expect(theClip().paused).toBe(false)
  expect(playIcon()).toBeNull()
})
