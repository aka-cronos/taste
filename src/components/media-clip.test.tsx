import { act, fireEvent, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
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

let isFrozen: ReturnType<typeof stubPlayback>['isFrozen']
let load: ReturnType<typeof stubPlayback>['load']
let seeked: ReturnType<typeof stubPlayback>['seeked']
let show: ReturnType<typeof stubPlayback>['show']
beforeEach(() => {
  ;({ isFrozen, load, seeked, show } = stubPlayback())
})

const LABELED = { label: 'Walkthrough' }

/** Renders the clip in view, with time in the test's hands. */
async function renderInView(props: { label?: string } = LABELED) {
  await renderWithRouter(<MediaClip clip={clip} {...props} />)
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  show(theClip())
}

const pass = (seconds: number) =>
  act(() => vi.advanceTimersByTime(seconds * 1000))

/** Pauses the clip as the browser does: nobody asked for it. */
const interrupt = () => act(() => theClip().pause())

const starts = () =>
  vi.mocked(window.HTMLMediaElement.prototype.play).mock.calls.length

function hidePage() {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  onTestFinished(() => hidden.mockRestore())
  fireEvent(document, new Event('visibilitychange'))
  return () => {
    hidden.mockRestore()
    fireEvent(document, new Event('visibilitychange'))
  }
}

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
  load(theClip())
  expect(theClip().currentTime).toBe(0.001)
  expect(playIcon()).toBeTruthy()
  fireEvent.click(toggle('Play'))
  expect(theClip().paused).toBe(false)
  expect(playIcon()).toBeNull()
})

it('starts on its own with no start time to seek to', async () => {
  await render()
  show(theClip())
  load(theClip())
  expect(theClip().getAttribute('src')).toBe('/media/k/clip')
  expect(theClip().paused).toBe(false)
  expect(theClip().seeking).toBe(false)
  expect(isFrozen(theClip())).toBe(false)
})

it('seeks to its first frame while it waits, which Safari needs to show it', async () => {
  setViewport(DESKTOP_WIDTH, { reducedMotion: true })
  await render()
  show(theClip())
  // Asked for earlier, it would become a start time.
  expect(theClip().currentTime).toBe(0)
  load(theClip())
  expect(theClip().currentTime).toBe(0.001)
  expect(theClip().paused).toBe(true)
})

it('shows its first frame when it had its data before it had to wait', async () => {
  await render()
  show(theClip())
  show(theClip(), false)
  load(theClip())
  expect(theClip().currentTime).toBe(0)
  reduceMotion(true)
  show(theClip())
  expect(theClip().currentTime).toBe(0.001)
})

it('plays at once on a tap, also in the middle of that seek', async () => {
  setViewport(DESKTOP_WIDTH, { reducedMotion: true })
  await render()
  show(theClip())
  load(theClip())
  expect(theClip().seeking).toBe(true)
  // No wait in between: the browser may refuse to play after one.
  fireEvent.click(toggle('Play'))
  expect(theClip().paused).toBe(false)
  load(theClip())
  expect(theClip().seeking).toBe(false)
  expect(isFrozen(theClip())).toBe(false)
})

it('keeps the frame on screen when a tap comes after that seek', async () => {
  setViewport(DESKTOP_WIDTH, { reducedMotion: true })
  await render()
  show(theClip())
  load(theClip())
  seeked(theClip())
  fireEvent.click(toggle('Play'))
  expect(theClip().currentTime).toBe(0.001)
  expect(theClip().paused).toBe(false)
  expect(isFrozen(theClip())).toBe(false)
})

it('plays without a freeze when reduced motion turns off during that seek', async () => {
  await render()
  show(theClip())
  load(theClip())
  theClip().currentTime = 1
  seeked(theClip())
  reduceMotion(true)
  expect(theClip().seeking).toBe(true)
  reduceMotion(false)
  expect(theClip().paused).toBe(false)
  expect(isFrozen(theClip())).toBe(false)
})

it.each([
  ['an item', LABELED],
  ['a card', {}],
])('plays again each time the browser pauses it, on %s', async (_, props) => {
  await renderInView(props)
  for (let time = 0; time < 5; time += 1) {
    pass(15)
    interrupt()
    expect(theClip().paused).toBe(false)
    expect(playIcon()).toBeNull()
  }
})

it('does not fight a browser that keeps pausing it, and plays once it stops', async () => {
  await renderInView()
  theClip().addEventListener('play', interrupt)
  interrupt()
  pass(30)
  expect(theClip().paused).toBe(true)
  expect(playIcon()).toBeTruthy()
  // Every few seconds.
  expect(starts()).toBeLessThanOrEqual(12)
  theClip().removeEventListener('play', interrupt)
  pass(5)
  expect(theClip().paused).toBe(false)
  expect(playIcon()).toBeNull()
})

it('plays at once on a tap while the browser keeps pausing it', async () => {
  await renderInView()
  interrupt()
  fireEvent.click(toggle('Play'))
  expect(theClip().paused).toBe(false)
  expect(playIcon()).toBeNull()
})

it('stays paused when the viewer pauses it after the browser did', async () => {
  await renderInView()
  interrupt()
  fireEvent.click(toggle('Play'))
  fireEvent.click(toggle('Pause'))
  pass(30)
  expect(theClip().paused).toBe(true)
  expect(playIcon()).toBeTruthy()
})

it('does not play out of view after the browser paused it', async () => {
  await renderInView()
  interrupt()
  show(theClip(), false)
  const before = starts()
  pass(30)
  expect(starts()).toBe(before)
  expect(theClip().paused).toBe(true)
})

it('plays again after the browser pauses it, also with reduced motion once the viewer started it', async () => {
  setViewport(DESKTOP_WIDTH, { reducedMotion: true })
  await renderInView()
  fireEvent.click(toggle('Play'))
  pass(5)
  interrupt()
  expect(theClip().paused).toBe(false)
  const showPage = hidePage()
  interrupt()
  expect(theClip().paused).toBe(true)
  showPage()
  expect(theClip().paused).toBe(false)
})

it('does not insist where the browser refuses to play it', async () => {
  vi.mocked(window.HTMLMediaElement.prototype.play).mockRejectedValueOnce(
    new DOMException('Low power mode', 'NotAllowedError'),
  )
  await renderInView()
  await act(() => Promise.resolve())
  pass(30)
  expect(starts()).toBe(1)
  expect(playIcon()).toBeTruthy()
})

it('plays on when an earlier start is refused after the viewer started it', async () => {
  let refuse: (reason: DOMException) => void = () => undefined
  const refused = new Promise<void>((_resolve, reject) => {
    refuse = reject
  })
  vi.mocked(window.HTMLMediaElement.prototype.play).mockReturnValueOnce(refused)
  await render()
  show(theClip())
  fireEvent.click(toggle('Pause'))
  fireEvent.click(toggle('Play'))
  await act(async () => {
    refuse(new DOMException('Low power mode', 'NotAllowedError'))
    await refused.catch(() => undefined)
  })
  expect(theClip().paused).toBe(false)
  expect(playIcon()).toBeNull()
})

it('stays paused in the background once the viewer pauses it', async () => {
  await render()
  show(theClip())
  fireEvent.click(toggle('Pause'))
  hidePage()()
  expect(theClip().paused).toBe(true)
  expect(playIcon()).toBeTruthy()
})

it('keeps its play icon when the viewer pauses it as it starts', async () => {
  await render()
  show(theClip())
  fireEvent.click(toggle('Pause'))
  // Browsers tell that it started a moment later.
  fireEvent.play(theClip())
  expect(playIcon()).toBeTruthy()
})
