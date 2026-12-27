import { readFile } from 'node:fs/promises'
import type { Browser } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import type { Locator } from 'e2e'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import type { Media } from './support/item-gallery'
import {
  clipState,
  seedGallery,
  selected,
  swipeLeft,
  tallClip,
  verifyPlayback,
} from './support/item-gallery'
import { executeLocalSql } from './support/local-sql'
import { ownedInboxWriterTest, ownedTest } from './support/owned'

const still = (color: string): Media => ({
  bytes: new TextEncoder().encode(
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="${color}"/><circle cx="160" cy="90" r="54" fill="#fac76b"/></svg>`,
  ),
  height: 180,
  type: 'image/svg+xml',
  width: 320,
})

const firstImage = still('#1e4550')
const lastImage = still('#50356a')

// Changes color halfway through its loop.
const animatedGif: Media = {
  bytes: Buffer.from(
    'R0lGODlhYABAAIEAAP///+aKNAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQALgAAACwAAAAAYABAAAAIzwADCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypy5EoDNmwBoisTJE6fOjj2D2vyZUajRoUQpHl2aVOLSp00hPmUateFUqFUVXp2aNeFWrF0NfqUaluBYsGUDnCWbdu3RtAPdGoUrUK5Qumrt9sSrdy/fvkj/AsZbF3BOwnn1Io5rdzFjuY4fn41sdjLlglsvI+SqWavfzqBDix5NurTp06hTq17NurXr17Bjy55NuzbogAAh+QQBLgACACwAAAAAYABAAIH///85X7IAAAAAAAAIzwADCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJcyOAmzgB1AyZs2fOnRx9Cr0JFOPQo0SLTkTKVGlEplCdPoTaVCpDqlGtJsRKVStCrlm9FgRbVexAsmHNoi2rdu1Rs2fdDoUrUO5cunaF0g2Q1+devn2T7g0sGC/hv3X7Io4rdzFjt44fk41McC1lg1wvf02r+aDezqBDix5NurTp06hTq17NurXr17Bjy55Nu7bKgAA7',
    'base64',
  ),
  height: 64,
  type: 'image/gif',
  width: 96,
}

const youtube = 'https://www.youtube.com/shorts/EXAMPLE0001'
const vimeo = 'https://vimeo.com/123456789'
const description = 'A short description for the gallery.'
const note = 'A note under the media.'
const badgeText = /^1\/\d+$/u

// Cards pause off screen, and items from parallel tests can push them below the
// fold at any time, so bring the card back into view before every read.
async function cardClipState(browser: Browser, path: string) {
  const selector = `a[href="${path}"] video`
  await browser.evaluate(query => {
    document
      .querySelector(query)
      ?.scrollIntoView({ behavior: 'instant', block: 'center' })
    return true
  }, selector)
  return clipState(browser, selector)
}

async function expectAnimation(image: Locator) {
  await expect(image).toBeVisible()
  const original = await readFile(await image.screenshot())
  await expect
    .poll(
      async () => {
        const next = await readFile(await image.screenshot())
        return next.equals(original)
      },
      { timeout: 4000 },
    )
    .toBe(false)
}

describe('Item galleries', { session: 'owner' }, () => {
  ownedTest(
    'shows the first media on gallery cards and counts additional files',
    async ({ app, browser, ownedPaths, screen }) => {
      const multi = await seedGallery({ app, ownedPaths }, 'Clip cover', [
        tallClip,
        firstImage,
      ])
      const solo = await seedGallery({ app, ownedPaths }, 'Clip only', [
        tallClip,
      ])
      await browser.setViewport({ width: 1280, height: 900 })
      await app.open('/')

      const card = screen.getByRole('link', 'Clip cover')
      await expect(card.getByText('1/2')).toBeVisible()
      await expect(card.getByRole('img')).toHaveCount(0)
      await expect(
        screen.getByRole('link', 'Clip only').getByText(badgeText),
      ).toHaveCount(0)
      for (const item of [multi, solo]) {
        // biome-ignore lint/performance/noAwaitInLoops: scroll to and verify each card in order
        await expect
          .poll(() => cardClipState(browser, item.path))
          .toMatchObject({
            controls: false,
            crop: 150,
            fit: 'cover',
            inline: true,
            loop: true,
            muted: true,
            playing: true,
            source: item.urls[0],
          })
      }
    },
  )

  ownedInboxWriterTest(
    'shows the inbox count badge and previews all media before publication',
    async ({ app, browser, ownedPaths, screen }) => {
      const item = await seedGallery(
        { app, ownedPaths },
        'Inbox media',
        [firstImage, tallClip, lastImage],
        { status: 'inbox' },
      )
      await app.open('/inbox')
      await waitForHydration(
        browser,
        `[aria-label="Preview 3 files"][href="${item.path}"]`,
      )
      const row = screen
        .getByRole('listitem')
        .filter({ has: screen.getByRole('link', 'Inbox media') })
      const preview = row.getByRole('link', 'Preview 3 files')
      await expect(preview.getByText('1/3')).toBeVisible()

      await preview.tap()
      const drawer = screen.getByRole('dialog', 'Inbox media')
      const carousel = drawer.getByRole('region', 'Files')
      const next = carousel.getByRole('button', 'Next slide')
      await selected(carousel, 1)
      await expect(next).toBeEnabled()
      await next.tap()
      await selected(carousel, 2)
      await verifyPlayback(browser, '[role="dialog"] video')
      await next.tap()

      await selected(carousel, 3)
      await expect(
        carousel.getByRole('group', '3 of 3').getByRole('img', 'Inbox media'),
      ).toHaveAttribute('src', item.urls[2] ?? '')
      await expect(
        drawer.getByText('Inbox · only you can see this'),
      ).toBeVisible()
    },
  )

  ownedTest(
    'keeps clips paused on their first frame with reduced motion',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery({ app, ownedPaths }, 'Still clip', [
        tallClip,
      ])
      await browser.emulateMedia({ reducedMotion: 'reduce' })
      await app.open('/')
      await expect
        .poll(() => cardClipState(browser, path))
        .toMatchObject({
          firstFrame: true,
          paused: true,
          reducedMotion: true,
        })

      await app.open(path)
      await expect
        .poll(() => clipState(browser, 'main video'))
        .toMatchObject({
          controls: false,
          firstFrame: true,
          paused: true,
          playIcon: true,
          reducedMotion: true,
        })

      const play = screen.getByRole('button', 'Play Still clip')
      await expect(play).toBeVisible()
      await play.tap()
      await verifyPlayback(browser, 'main video')

      await browser.emulateMedia({ reducedMotion: 'no-preference' })
      await expect
        .poll(() => clipState(browser, 'main video'))
        .toMatchObject({ playing: true })
      await browser.emulateMedia({ reducedMotion: 'reduce' })
      await expect
        .poll(() => clipState(browser, 'main video'))
        .toMatchObject({ firstFrame: true, paused: true, reducedMotion: true })

      await browser.emulateMedia({ reducedMotion: 'no-preference' })
      await app.open('/')
      await expect
        .poll(() => cardClipState(browser, path))
        .toMatchObject({ playing: true })
      await browser.emulateMedia({ reducedMotion: 'reduce' })
      await expect
        .poll(() => cardClipState(browser, path))
        .toMatchObject({ firstFrame: true, paused: true, reducedMotion: true })
    },
  )

  ownedTest(
    'navigates every slide in the drawer and page while keeping item text in view',
    async ({ app, browser, ownedPaths, screen }) => {
      const { id, path, urls } = await seedGallery(
        { app, ownedPaths },
        'Field notes',
        [firstImage, tallClip, lastImage],
        { description, note },
      )
      await executeLocalSql(
        app,
        `INSERT OR IGNORE INTO tags (name, normalized_name) VALUES ('field study', 'field study');
       INSERT INTO item_tags (item_id, tag_id)
         SELECT '${id}', id FROM tags WHERE normalized_name = 'field study';`,
      )
      await browser.setViewport({ width: 390, height: 844 })
      await app.open('/')
      await waitForHydration(browser, `a[href="${path}"]`)
      await screen.getByRole('link', 'Field notes').tap()

      const drawer = screen.getByRole('dialog', 'Field notes')
      const carousel = drawer.getByRole('region', 'Files')
      const first = carousel.getByRole('button', 'Show file 1')
      await expect(
        carousel.getByRole('group', '1 of 3').getByRole('img', 'Field notes'),
      ).toHaveAttribute('src', urls[0] ?? '')
      const next = carousel.getByRole('button', 'Next slide')
      await expect(next).toBeEnabled()
      await next.tap()
      await selected(carousel, 2)
      await verifyPlayback(browser, '[role="dialog"] video')
      await carousel.getByRole('button', 'Previous slide').tap()
      await selected(carousel, 1)
      await first.press('ArrowRight')
      await selected(carousel, 2)
      await carousel.getByRole('button', 'Show file 3').tap()
      await selected(carousel, 3)
      await expect(
        carousel.getByRole('group', '3 of 3').getByRole('img', 'Field notes'),
      ).toHaveAttribute('src', urls[2] ?? '')
      await expect(drawer.getByText(note)).toBeVisible()

      await app.open(path)
      await waitForHydration(browser, 'main [aria-label="Files"]')
      const pageCarousel = screen.getByRole('region', 'Files')
      await expect(pageCarousel.getByRole('button', 'Next slide')).toBeEnabled()
      await swipeLeft(browser, 'main [aria-label="1 of 3"] img')

      await selected(pageCarousel, 2)
      await verifyPlayback(browser, 'main video')
      await expect(
        screen.getByRole('list', 'Tags').getByText('field study'),
      ).toBeVisible()
      await expect
        .poll(() =>
          browser.evaluate(
            ([expectedDescription, expectedNote]) => {
              const gallery = document.querySelector(
                'main [aria-label="Files"]',
              )
              const tags = document.querySelector('main [aria-label="Tags"]')
              const paragraphs = [
                ...document.querySelectorAll('main article p'),
              ].filter(
                element =>
                  element.textContent === expectedDescription ||
                  element.textContent === expectedNote,
              )
              return (
                gallery !== null &&
                tags !== null &&
                paragraphs.length === 2 &&
                scrollY === 0 &&
                [...paragraphs, tags].every(element => {
                  const box = element.getBoundingClientRect()
                  return (
                    box.top >= gallery.getBoundingClientRect().bottom &&
                    box.bottom <= innerHeight
                  )
                })
              )
            },
            [description, note],
          ),
        )
        .toBe(true)
    },
  )

  ownedTest(
    'marks YouTube and Vimeo thumbnails and opens the original video from the detail',
    async ({ app, browser, ownedPaths, screen }) => {
      const yt = await seedGallery(
        { app, ownedPaths },
        'YouTube gallery',
        [firstImage, lastImage],
        { sourceUrl: youtube },
      )
      const vm = await seedGallery(
        { app, ownedPaths },
        'Vimeo video',
        [firstImage],
        { sourceUrl: vimeo },
      )
      await app.open('/')
      await expect
        .poll(() =>
          browser.evaluate(
            paths =>
              paths.every(path => {
                const card = document.querySelector(`a[href="${path}"]`)
                return (
                  !!card?.querySelector('[data-play-mark] svg') &&
                  !!card.querySelector('img')?.naturalWidth
                )
              }),
            [yt.path, vm.path],
          ),
        )
        .toBe(true)

      await browser.setViewport({ width: 390, height: 844 })
      await app.open(yt.path)
      const carousel = screen.getByRole('region', 'Files')
      const cover = carousel.getByRole('link', 'YouTube gallery')
      await waitForHydration(browser, 'main [aria-label="Files"]')
      await expect(carousel.getByRole('button', 'Next slide')).toBeEnabled()
      await expect(cover).toHaveAttribute('href', youtube)
      await expect(
        screen.getByRole('link', 'Watch on YouTube'),
      ).toHaveAttribute('href', youtube)
      await expect(
        browser.locator('main [aria-label="1 of 2"] a [data-play-mark] svg'),
      ).toBeVisible()
      await expect(browser.locator('main iframe, main video')).toHaveCount(0)
      const tabsBeforeSwipe = browser.tabs().length
      await swipeLeft(browser, 'main [aria-label="1 of 2"] img')
      await selected(carousel, 2)
      expect(browser.tabs().length).toBe(tabsBeforeSwipe)
      await carousel.getByRole('button', 'Show file 1').tap()
      await browser.route(youtube, route =>
        route.fulfill({
          body: 'Synthetic external destination',
          contentType: 'text/plain',
        }),
      )
      const popup = await browser.waitForPopup(() => cover.tap())
      expect(await browser.url()).toBe(youtube)
      await popup.close()

      await app.open(vm.path)
      await expect(screen.getByRole('link', 'Watch on Vimeo')).toHaveAttribute(
        'href',
        vimeo,
      )
      await expect(browser.locator('main a [data-play-mark] svg')).toBeVisible()
      await expect(browser.locator('main iframe, main video')).toHaveCount(0)
    },
  )

  ownedTest(
    'animates a GIF in the card and detail',
    async ({ app, ownedPaths, screen }) => {
      const { path, urls } = await seedGallery(
        { app, ownedPaths },
        'Animated study',
        [animatedGif],
      )
      await app.open('/')
      const card = screen
        .getByRole('link', 'Animated study')
        .getByRole('img', 'Animated study')
      await expect(card).toHaveAttribute('src', urls[0] ?? '')
      await expectAnimation(card)

      await app.open(path)
      const detail = screen.getByRole('img', 'Animated study')
      await expect(detail).toHaveAttribute('src', urls[0] ?? '')
      await expectAnimation(detail)
    },
  )

  ownedTest(
    'renders a single image on the card and detail without gallery controls',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery({ app, ownedPaths }, 'Still study', [
        firstImage,
      ])
      await app.open('/')
      const card = screen.getByRole('link', 'Still study')
      await expect(card.getByRole('img', 'Still study')).toBeVisible()
      await expect(card.getByText(badgeText)).toHaveCount(0)

      await app.open(path)
      await expect(screen.getByRole('img', 'Still study')).toBeVisible()
      await expect(screen.getByRole('region', 'Files')).toHaveCount(0)
      await expect
        .poll(() =>
          browser.evaluate(() => {
            const img = document.querySelector<HTMLImageElement>(
              'main img[alt="Still study"]',
            )
            const box = img?.getBoundingClientRect()
            return (
              img?.naturalWidth === 320 &&
              box !== undefined &&
              Math.round((box.width / box.height) * 100) === 178
            )
          }),
        )
        .toBe(true)
    },
  )
})
