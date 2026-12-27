import type { Browser } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import {
  clipState,
  seedGallery,
  selected,
  swipeLeft,
  verifyPlayback,
  wideClip,
} from './support/item-gallery'
import { ownedInboxWriterTest, ownedTest } from './support/owned'

// On its own, a clip as wide as the phone or wider overflows its page (#256).
const loop = { ...wideClip, height: 180, width: 320 }
const loops = [wideClip, wideClip, wideClip] as const

const pageVideo = 'main video'
const slideVideo = (index: number) => `main [aria-label="${index} of 3"] video`

const expectPaused = (
  browser: Browser,
  selector: string,
  expected: { firstFrame?: true } = {},
) =>
  expect
    .poll(() => clipState(browser, selector))
    .toMatchObject({
      controls: false,
      paused: true,
      playIcon: true,
      ...expected,
    })

/** Waits until the clip stops moving with its slide or its drawer. */
const settled = (browser: Browser, selector: string) =>
  expect
    .poll(() =>
      browser.evaluate(async query => {
        const place = () => {
          const box = document.querySelector(query)?.getBoundingClientRect()
          return box && `${box.x} ${box.y}`
        }
        const before = place()
        await new Promise(resolve => {
          setTimeout(resolve, 100)
        })
        return before !== undefined && place() === before
      }, selector),
    )
    .toBe(true)

/** What a tap would hit, other than the clip's button, across its picture. */
const coveredBy = (browser: Browser, selector: string) =>
  browser.evaluate(query => {
    const clip = document.querySelector(query)
    const button = clip?.parentElement?.querySelector('button')
    if (!(clip && button)) {
      return ['no clip']
    }
    const box = clip.getBoundingClientRect()
    const steps = Array.from({ length: 21 }, (_, step) => 0.02 + step * 0.048)
    const hits = steps.flatMap(x =>
      steps.map(y =>
        document.elementFromPoint(
          box.x + box.width * x,
          box.y + box.height * y,
        ),
      ),
    )
    return [...new Set(hits)]
      .filter(hit => !(hit && button.contains(hit)))
      .map(hit => hit?.outerHTML.slice(0, 120) ?? 'nothing')
  }, selector)

/** Waits until the clip plays in place, with nothing over any part of it. */
async function playsClear(browser: Browser, selector: string) {
  await verifyPlayback(browser, selector)
  await settled(browser, selector)
  expect(await coveredBy(browser, selector)).toEqual([])
}

/**
 * Drags with the pointer, so it starts on whatever is on top there. `start` and
 * `end` are parts of the width of the picture.
 */
async function dragFrom(
  browser: Browser,
  selector: string,
  start: number,
  end: number,
) {
  const box = await browser.locator(selector).boundingBox()
  if (!box) {
    throw new Error('Missing clip')
  }
  const x = box.x + box.width * start
  const y = box.y + box.height / 2
  const distance = box.width * (end - start)
  await browser.mouse.move(x, y)
  await browser.mouse.down()
  await browser.mouse.move(x + distance * 0.4, y)
  await browser.mouse.move(x + distance, y)
  await browser.mouse.up()
}

describe('Clean clips', { session: 'owner' }, () => {
  ownedInboxWriterTest(
    'A playing clip on its own has no native controls or overlay in the drawer, item page and inbox preview',
    async ({ app, browser, ownedPaths, screen }) => {
      const published = await seedGallery(
        { app, ownedPaths },
        'Standalone loop',
        [loop],
      )
      const inbox = await seedGallery(
        { app, ownedPaths },
        'Inbox standalone loop',
        [loop],
        { status: 'inbox' },
      )
      await browser.setViewport({ width: 390, height: 844 })

      await app.open('/')
      await waitForHydration(browser, `a[href="${published.path}"]`)
      await screen.getByRole('link', 'Standalone loop').tap()
      await playsClear(browser, '[role="dialog"] video')

      await app.open(published.path)
      await playsClear(browser, pageVideo)

      await app.open('/inbox')
      await waitForHydration(browser, `a[href="${inbox.path}"]`)
      await screen.getByRole('link', 'Inbox standalone loop').tap()
      await playsClear(browser, '[role="dialog"] video')
    },
  )

  ownedInboxWriterTest(
    'A wide clip in a carousel is clear in every view, and a drag from either edge moves the carousel without toggling it',
    async ({ app, browser, ownedPaths, screen }) => {
      const published = await seedGallery(
        { app, ownedPaths },
        'Wide clip',
        loops,
      )
      const inbox = await seedGallery(
        { app, ownedPaths },
        'Wide inbox clip',
        loops,
        { status: 'inbox' },
      )
      const views = [
        ['/', published.path, '[role="dialog"]'],
        [published.path, null, 'main'],
        ['/inbox', inbox.path, '[role="dialog"]'],
      ] as const
      const carousel = screen.getByRole('region', 'Files')
      for (const width of [390, 1280]) {
        // biome-ignore lint/performance/noAwaitInLoops: one browser walks the views in order
        await browser.setViewport({ width, height: 844 })
        for (const [start, link, view] of views) {
          // biome-ignore lint/performance/noAwaitInLoops: one browser walks the views in order
          await app.open(start)
          if (link) {
            await waitForHydration(browser, `a[href="${link}"]`)
            await browser.locator(`a[href="${link}"]`).first().tap()
          }
          await waitForHydration(browser, `${view} [aria-label="Files"]`)
          await expect(carousel.getByRole('button', 'Next slide')).toBeEnabled()
          const first = `${view} [aria-label="1 of 3"] video`
          const second = `${view} [aria-label="2 of 3"] video`
          await playsClear(browser, first)
          await dragFrom(browser, first, 0.945, 0.345)
          await selected(carousel, 2)
          // Both arrows are enabled here.
          await playsClear(browser, second)
          await dragFrom(browser, second, 0.055, 0.655)
          await selected(carousel, 1)
          await verifyPlayback(browser, first)
        }
      }
    },
  )

  ownedTest(
    'A tap pauses the clip and shows a play icon, and another tap plays it and removes the icon',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery({ app, ownedPaths }, 'Tap loop', [
        loop,
      ])
      await app.open(path)
      await verifyPlayback(browser, pageVideo)

      await screen.getByRole('button', 'Pause Tap loop').tap()
      await expectPaused(browser, pageVideo)
      await screen.getByRole('button', 'Play Tap loop').tap()

      await verifyPlayback(browser, pageVideo)
    },
  )

  ownedTest(
    'The clip is one focusable control with an accessible name and Enter and Space toggle it',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery({ app, ownedPaths }, 'Keyboard loop', [
        loop,
      ])
      await app.open(path)
      await verifyPlayback(browser, pageVideo)
      await screen.getByRole('link', 'Gallery').press('Tab')
      const pause = screen.getByRole('button', 'Pause Keyboard loop')
      await expect(pause).toHaveCount(1)
      await expect(browser.locator('main button:focus')).toHaveAccessibleName(
        'Pause Keyboard loop',
      )

      await browser.keyboard.press('Enter')
      await expectPaused(browser, pageVideo)
      await expect(browser.locator('main button:focus')).toHaveAccessibleName(
        'Play Keyboard loop',
      )
      await expect(browser.locator(pageVideo)).toHaveAttribute(
        'aria-hidden',
        'true',
      )
      await expect(browser.locator('main video + button svg')).toHaveAttribute(
        'aria-hidden',
        'true',
      )
      await browser.keyboard.press('Space')

      await verifyPlayback(browser, pageVideo)
      await expect(browser.locator('main button:focus')).toHaveAccessibleName(
        'Pause Keyboard loop',
      )
    },
  )

  ownedTest(
    'A clip that cannot autoplay shows its first frame and play icon, and a tap plays it',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery(
        { app, ownedPaths },
        'Autoplay fallback loop',
        [loop],
      )
      const play = screen.getByRole('button', 'Play Autoplay fallback loop')
      await browser.emulateMedia({ reducedMotion: 'reduce' })
      await app.open(path)
      await expectPaused(browser, pageVideo, { firstFrame: true })
      await play.tap()
      await verifyPlayback(browser, pageVideo)

      await browser.emulateMedia({ reducedMotion: 'no-preference' })
      await browser.addInitScript(() => {
        const playMedia = HTMLMediaElement.prototype.play
        let clicked = false
        document.addEventListener(
          'click',
          () => {
            clicked = true
          },
          { capture: true, once: true },
        )
        HTMLMediaElement.prototype.play = function () {
          return clicked
            ? playMedia.call(this)
            : Promise.reject(
                new DOMException('Autoplay is blocked', 'NotAllowedError'),
              )
        }
      })
      await app.open(path)
      await expectPaused(browser, pageVideo, { firstFrame: true })
      await play.tap()

      await verifyPlayback(browser, pageVideo)
    },
  )

  ownedTest(
    'A clip the viewer paused stays paused when its slide comes back',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery(
        { app, ownedPaths },
        'Persistent pause loops',
        loops,
      )
      await app.open(path)
      await verifyPlayback(browser, slideVideo(1))
      const files = screen.getByRole('region', 'Files')
      const first = files.getByRole('group', '1 of 3')
      await first.getByRole('button', 'Pause Persistent pause loops').tap()
      await expectPaused(browser, slideVideo(1))

      await files.getByRole('button', 'Next slide').tap()
      await selected(files, 2)
      await verifyPlayback(browser, slideVideo(2))
      await files.getByRole('button', 'Previous slide').tap()

      await selected(files, 1)
      await expect(
        first.getByRole('button', 'Play Persistent pause loops'),
      ).toBeVisible()
      await expectPaused(browser, slideVideo(1))
    },
  )

  ownedTest(
    'A touch swipe low on the clip moves the carousel without toggling playback, and arrow keys work from clip focus',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery(
        { app, ownedPaths },
        'Swipe loops',
        loops,
      )
      await browser.setViewport({ width: 390, height: 844 })
      await app.open(path)
      const files = screen.getByRole('region', 'Files')
      const first = files.getByRole('group', '1 of 3')
      const second = files.getByRole('group', '2 of 3')
      await expect(files.getByRole('button', 'Next slide')).toBeEnabled()

      await verifyPlayback(browser, slideVideo(1))
      // The bottom of the picture is where native controls used to be.
      await swipeLeft(browser, 'main [aria-label="1 of 3"] button', 0.95)
      await selected(files, 2)
      await files.getByRole('button', 'Previous slide').tap()
      await selected(files, 1)
      await verifyPlayback(browser, slideVideo(1))

      await first.getByRole('button', 'Pause Swipe loops').press('ArrowRight')
      await selected(files, 2)
      await verifyPlayback(browser, slideVideo(2))
      await second.getByRole('button', 'Pause Swipe loops').press('ArrowLeft')

      await selected(files, 1)
      await verifyPlayback(browser, slideVideo(1))
    },
  )

  ownedTest(
    'A tap on a clip card opens its item',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery({ app, ownedPaths }, 'Card loop', [
        loop,
      ])
      await app.open('/')
      await waitForHydration(browser, `a[href="${path}"]`)
      const card = screen.getByRole('link', 'Card loop')
      await card.scrollIntoView()
      await verifyPlayback(browser, `a[href="${path}"] video`)
      await expect(card.getByRole('button')).toHaveCount(0)

      await card.tap()

      await expect(screen.getByRole('dialog', 'Card loop')).toBeVisible()
    },
  )
})
