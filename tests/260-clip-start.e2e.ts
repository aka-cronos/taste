import type { Browser } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import {
  clipState,
  seedGallery,
  selected,
  verifyPlayback,
  wideClip,
} from './support/item-gallery'
import { ownedTest } from './support/owned'

const clip = { ...wideClip, height: 180, width: 320 }
const pageVideo = 'main video'
const drawerVideo = '[role="dialog"] video'

interface Start {
  active: boolean
  at: number
  duringClick: boolean
  seeking: boolean
  source: string
}

async function recordStarts(browser: Browser) {
  await browser.addInitScript(() => {
    const { play } = HTMLMediaElement.prototype
    let click: MouseEvent | undefined
    document.addEventListener(
      'click',
      event => {
        click = event
      },
      { capture: true },
    )
    HTMLMediaElement.prototype.play = function () {
      const starts: Start[] = JSON.parse(this.dataset.testStarts ?? '[]')
      starts.push({
        active: navigator.userActivation.isActive,
        at: performance.now(),
        duringClick: click !== undefined && click.eventPhase !== Event.NONE,
        seeking: this.seeking,
        source: this.getAttribute('src') ?? '',
      })
      this.dataset.testStarts = JSON.stringify(starts)
      return play.call(this)
    }
  })
}

async function startsFor(browser: Browser, selector: string): Promise<Start[]> {
  const recorded = await browser.evaluate(query => {
    const video = document.querySelector<HTMLVideoElement>(query)
    return video?.dataset.testStarts ?? '[]'
  }, selector)
  return JSON.parse(recorded)
}

async function expectCleanStart(
  browser: Browser,
  selector: string,
  source: string | undefined,
) {
  await verifyPlayback(browser, selector)
  const [first] = await startsFor(browser, selector)
  expect(first).toMatchObject({ seeking: false, source })
}

async function interruptPlayback(browser: Browser, selector: string) {
  await browser.evaluate(query => {
    const video = document.querySelector<HTMLVideoElement>(query)
    if (!video) {
      throw new Error('Missing clip')
    }
    video.dataset.testStarts = '[]'
    let interruptions = 0
    const pause = () => {
      interruptions += 1
      if (interruptions === 4) {
        video.removeEventListener('playing', pause)
        return
      }
      video.pause()
    }
    video.addEventListener('playing', pause)
    video.pause()
    return true
  }, selector)
}

async function expectRecovery(browser: Browser, selector: string) {
  await expect
    .poll(async () => (await startsFor(browser, selector)).length, {
      timeout: 15_000,
    })
    .toBe(4)
  await verifyPlayback(browser, selector)
  const starts = await startsFor(browser, selector)
  const gaps = starts
    .slice(1)
    .map((start, index) => start.at - (starts[index]?.at ?? start.at))
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(2900)
}

describe('Clip startup and browser pauses', { session: 'owner' }, () => {
  ownedTest(
    'Autoplay starts without a media fragment or a seek on cards, in the drawer, on the item page, and in the carousel',
    async ({ app, browser, ownedPaths, screen }) => {
      const solo = await seedGallery({ app, ownedPaths }, 'Clip start', [clip])
      const multi = await seedGallery({ app, ownedPaths }, 'Carousel start', [
        clip,
        wideClip,
      ])
      await recordStarts(browser)
      await app.open('/')
      const card = screen.getByRole('link', 'Clip start')
      const cardVideo = `a[href="${solo.path}"] video`
      await waitForHydration(browser, cardVideo)
      await card.scrollIntoView()
      await expectCleanStart(browser, cardVideo, solo.urls[0])

      await card.tap()
      await expectCleanStart(browser, drawerVideo, solo.urls[0])

      await app.open(solo.path)
      await expectCleanStart(browser, pageVideo, solo.urls[0])

      await app.open(multi.path)
      const files = screen.getByRole('region', 'Files')
      await waitForHydration(browser, 'main [aria-label="Files"]')
      await files.getByRole('button', 'Next slide').tap()

      await selected(files, 2)
      await expectCleanStart(
        browser,
        'main [aria-label="2 of 2"] video',
        multi.urls[1],
      )
    },
  )

  ownedTest(
    'A clip waiting with reduced motion shows its first frame and one tap during a seek starts it in the same activation',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path, urls } = await seedGallery(
        { app, ownedPaths },
        'Waiting clip',
        [clip],
      )
      await recordStarts(browser)
      await browser.emulateMedia({ reducedMotion: 'reduce' })
      await app.open(path)
      await expect
        .poll(() => clipState(browser, pageVideo))
        .toMatchObject({ firstFrame: true, paused: true, playIcon: true })

      await browser.evaluate(query => {
        const video = document.querySelector<HTMLVideoElement>(query)
        if (!video) {
          throw new Error('Missing clip')
        }
        // Force a real seek in the capture phase, before React handles the tap.
        video.parentElement?.addEventListener(
          'click',
          () => {
            video.currentTime = 0.25
            video.dataset.testSeekOnTap = String(video.seeking)
          },
          { capture: true, once: true },
        )
        return true
      }, pageVideo)
      await screen.getByRole('button', 'Play Waiting clip').tap()

      await expect(browser.locator(pageVideo)).toHaveAttribute(
        'data-test-seek-on-tap',
        'true',
      )
      await verifyPlayback(browser, pageVideo)
      expect(await startsFor(browser, pageVideo)).toMatchObject([
        {
          active: true,
          duringClick: true,
          seeking: false,
          source: urls[0],
        },
      ])
    },
  )

  ownedTest(
    'A gallery card recovers from repeated browser pauses with retries spaced out',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery(
        { app, ownedPaths },
        'Interrupted clip',
        [clip],
      )
      await recordStarts(browser)
      await app.open('/')
      await screen.getByRole('link', 'Interrupted clip').scrollIntoView()
      const cardVideo = `a[href="${path}"] video`
      await verifyPlayback(browser, cardVideo)

      await interruptPlayback(browser, cardVideo)
      await expectRecovery(browser, cardVideo)
    },
  )

  ownedTest(
    'The item detail recovers from repeated browser pauses with retries spaced out',
    async ({ app, browser, ownedPaths }) => {
      const { path } = await seedGallery(
        { app, ownedPaths },
        'Interrupted detail clip',
        [clip],
      )
      await recordStarts(browser)
      await app.open(path)
      await verifyPlayback(browser, pageVideo)

      await interruptPlayback(browser, pageVideo)
      await expectRecovery(browser, pageVideo)
    },
  )

  ownedTest(
    'A viewer pause persists across motion preference changes and a second tap resumes the clip',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery({ app, ownedPaths }, 'Viewer clip', [
        clip,
      ])
      await recordStarts(browser)
      await app.open(path)
      await verifyPlayback(browser, pageVideo)

      await screen.getByRole('button', 'Pause Viewer clip').tap()
      await browser.emulateMedia({ reducedMotion: 'reduce' })
      await browser.emulateMedia({ reducedMotion: 'no-preference' })

      await expect
        .poll(() => clipState(browser, pageVideo))
        .toMatchObject({ paused: true, playIcon: true })
      expect(await startsFor(browser, pageVideo)).toHaveLength(1)

      await screen.getByRole('button', 'Play Viewer clip').tap()
      await verifyPlayback(browser, pageVideo)
    },
  )
})
