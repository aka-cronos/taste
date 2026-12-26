import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Browser, WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import type { Locator } from 'e2e'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import { executeLocalSql } from './support/local-sql'
import { ownedInboxWriterTest, ownedTest } from './support/owned'
import type { SeedItem } from './support/seed-items'
import { seedItems } from './support/seed-items'

interface Media {
  bytes: Uint8Array
  height: number
  type: string
  width: number
}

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

// Original synthetic fixtures. The clip is taller than 2:3, and both files
// change color halfway through their loop.
const tallClip: Media = {
  bytes: Buffer.from(
    'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAM6bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAABdwAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAmR0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAABdwAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAwAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAXcAAAAAAABAAAAAAHcbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAYABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABh21pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAUdzdGJsAAAAt3N0c2QAAAAAAAAAAQAAAKdhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAMABIAAAASAAAAAAAAAABFUxhdmM2My4yNC4xMDAgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALWF2Y0MBQsAK/+EAFmdCwAraXsBEAAADAAQAAAMAIDxImoABAARozg/IAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAADlUAAAAAAAAAGHN0dHMAAAAAAAAAAQAAAAYAABAAAAAAFHN0c3MAAAAAAAAAAQAAAAEAAAAcc3RzYwAAAAAAAAABAAAAAQAAAAYAAAABAAAALHN0c3oAAAAAAAAAAAAAAAYAAAJvAAAACgAAAAoAAAAZAAAACgAAAAoAAAAUc3RjbwAAAAAAAAABAAADagAAAGJ1ZHRhAAAAWm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALWlsc3QAAAAlqXRvbwAAAB1kYXRhAAAAAQAAAABMYXZmNjMuMTYuMTAwAAAACGZyZWUAAAK4bWRhdAAAAlMGBf//T9xF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjUgcjMyMjIgYjM1NjA1YSAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0wIHJlZj0xIGRlYmxvY2s9MDowOjAgYW5hbHlzZT0wOjAgbWU9ZGlhIHN1Ym1lPTAgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MCBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTAgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9MCB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0wIHdlaWdodHA9MCBrZXlpbnQ9MjUwIGtleWludF9taW49NCBzY2VuZWN1dD0wIGludHJhX3JlZnJlc2g9MCByYz1jcmYgbWJ0cmVlPTAgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MACAAAAAFGWIhDoRigACHHHAAECyOAAIE9deAAAABkGaIBCiQAAAAAZBmkAQokAAAAAVQZpgPqNxQABPejgACJDHAAEO7P5/AAAABkGagBCiQAAAAAZBmqAQokA=',
    'base64',
  ),
  height: 48,
  type: 'video/mp4',
  width: 16,
}
// Wider than a phone, so its box fills the carousel from side to side.
const wideClip: Media = {
  bytes: Buffer.from(
    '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',
    'base64',
  ),
  height: 720,
  type: 'video/mp4',
  width: 1280,
}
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

interface Arrange {
  app: WebApp
  ownedPaths: string[]
}

async function seedGallery(
  { app, ownedPaths }: Arrange,
  title: string,
  media: readonly [Media, ...Media[]],
  options: Pick<SeedItem, 'description' | 'note' | 'sourceUrl' | 'status'> = {},
) {
  const id = randomUUID()
  const path = `/items/${id}`
  const files = media.map((file, index) => ({
    ...file,
    key: `${id}-${index}`,
  }))
  const cover = files.find(file => file.type.startsWith('image/')) ?? files[0]
  if (!cover) {
    throw new Error('A gallery fixture needs a cover')
  }
  ownedPaths.push(path)
  await seedItems(app, [
    {
      ...options,
      id,
      image: cover,
      title,
      type: options.sourceUrl ? 'link' : 'image',
    },
  ])
  const rows = files.map(
    ({ height, key, type, width }, position) =>
      `('${key}', '${id}', ${position}, '${type}', ${width}, ${height})`,
  )
  await executeLocalSql(
    app,
    `DELETE FROM item_media WHERE item_id = '${id}';
     INSERT INTO item_media (file_key, item_id, position, content_type, width, height)
     VALUES ${rows.join(', ')};`,
  )
  await Promise.all(
    files.map(async ({ bytes, key, type }) => {
      const response = await fetch(
        `${app.baseUrl}/cdn-cgi/local/explorer/api/r2/buckets/taste-images/objects/${key}`,
        {
          body: new Uint8Array(bytes),
          headers: { 'content-type': type },
          method: 'PUT',
        },
      )
      expect(response.ok).toBe(true)
      await response.body?.cancel()
    }),
  )
  return { id, path, urls: files.map(file => `/media/${file.key}`) }
}

const clipState = (browser: Browser, selector: string) =>
  browser.evaluate(query => {
    const clip = document.querySelector<HTMLVideoElement>(query)
    if (!clip) {
      return null
    }
    const { height, width } = clip.getBoundingClientRect()
    return {
      controls: clip.controls,
      crop: Math.round((height / width) * 100),
      fit: getComputedStyle(clip).objectFit,
      firstFrame: clip.readyState >= 2 && clip.currentTime <= 0.01,
      inline: clip.playsInline,
      loop: clip.loop,
      muted: clip.muted,
      paused: clip.paused,
      playIcon: !!clip.parentElement?.querySelector('svg'),
      playing: !clip.paused && clip.currentTime > 0.05,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      source: new URL(clip.currentSrc || clip.src).pathname,
    }
  }, selector)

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

const verifyPlayback = (browser: Browser, selector: string) =>
  expect
    .poll(() => clipState(browser, selector))
    .toMatchObject({
      controls: false,
      loop: true,
      muted: true,
      playIcon: false,
      playing: true,
    })

const expectPaused = (browser: Browser, selector: string) =>
  expect
    .poll(() => clipState(browser, selector))
    .toMatchObject({ controls: false, paused: true, playIcon: true })

const selected = (carousel: Locator, index: number) =>
  expect(carousel.getByRole('button', `Show file ${index}`)).toHaveAttribute(
    'aria-current',
    'true',
  )

function swipeLeft(browser: Browser, selector: string, height = 0.5) {
  // The web engine's locator swipe sends a mouse wheel event. Send touch
  // events to the slide to exercise the carousel's touch drag instead.
  return browser.evaluate(
    ([query, startHeight]) => {
      const target = document.querySelector(query)
      if (!target) {
        throw new Error('Missing active slide media')
      }
      const box = target.getBoundingClientRect()
      const steps = [
        ['touchstart', 0],
        ['touchmove', 0.12],
        ['touchmove', 0.35],
        ['touchmove', 0.62],
        ['touchend', 0.62],
      ] as const
      for (const [type, fraction] of steps) {
        const point = new Touch({
          clientX: box.x + box.width * (0.82 - fraction),
          clientY: box.y + box.height * startHeight,
          identifier: 1,
          target,
        })
        const touches = type === 'touchend' ? [] : [point]
        target.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            changedTouches: [point],
            targetTouches: touches,
            touches,
          }),
        )
      }
      return true
    },
    [selector, height] as const,
  )
}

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
    'pauses and plays a clip with a tap or the keyboard, with nothing over it while it plays',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery({ app, ownedPaths }, 'Tapped clip', [
        tallClip,
      ])
      await browser.setViewport({ width: 390, height: 844 })
      await app.open(path)
      await waitForHydration(browser, 'main [aria-label$="Tapped clip"]')
      const pause = screen.getByRole('button', 'Pause Tapped clip')
      const play = screen.getByRole('button', 'Play Tapped clip')
      await verifyPlayback(browser, 'main video')

      await pause.tap()
      await expect(play).toBeVisible()
      await expectPaused(browser, 'main video')
      await play.tap()
      await expect(pause).toBeVisible()
      await verifyPlayback(browser, 'main video')

      await pause.press('Enter')
      await expect(play).toBeVisible()
      await expectPaused(browser, 'main video')
      await play.press('Space')
      await expect(pause).toBeVisible()
      await verifyPlayback(browser, 'main video')
    },
  )

  ownedTest(
    'moves the carousel from a clip and keeps it paused when it comes back',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery({ app, ownedPaths }, 'Swiped clip', [
        tallClip,
        lastImage,
      ])
      await browser.setViewport({ width: 390, height: 844 })
      await app.open(path)
      await waitForHydration(browser, 'main [aria-label="Files"]')
      const carousel = screen.getByRole('region', 'Files')
      const pause = carousel.getByRole('button', 'Pause Swiped clip')
      const play = carousel.getByRole('button', 'Play Swiped clip')
      const next = carousel.getByRole('button', 'Next slide')
      const previous = carousel.getByRole('button', 'Previous slide')
      const clipButton = 'main [aria-label="1 of 2"] button'
      await expect(next).toBeEnabled()
      await verifyPlayback(browser, 'main video')

      // The bottom of the picture is where native controls used to be.
      await swipeLeft(browser, clipButton, 0.95)
      await selected(carousel, 2)
      await previous.tap()
      await selected(carousel, 1)
      await expect(pause).toBeVisible()
      await verifyPlayback(browser, 'main video')

      await pause.tap()
      await expect(play).toBeVisible()
      await play.press('ArrowRight')
      await selected(carousel, 2)
      await carousel.getByRole('button', 'Show file 2').press('ArrowLeft')
      await selected(carousel, 1)
      await expect(play).toBeVisible()
      await expectPaused(browser, 'main video')
    },
  )

  ownedInboxWriterTest(
    'leaves a wide clip clear in every view and moves from its edges',
    async ({ app, browser, ownedPaths, screen }) => {
      const files = [wideClip, wideClip, lastImage] as const
      const published = await seedGallery(
        { app, ownedPaths },
        'Wide clip',
        files,
      )
      const inbox = await seedGallery(
        { app, ownedPaths },
        'Wide inbox clip',
        files,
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
          await verifyPlayback(browser, first)
          await settled(browser, first)
          expect(await coveredBy(browser, first)).toEqual([])
          await dragFrom(browser, first, 0.945, 0.345)
          await selected(carousel, 2)
          // Both arrows are enabled here.
          await verifyPlayback(browser, second)
          await settled(browser, second)
          expect(await coveredBy(browser, second)).toEqual([])
          await dragFrom(browser, second, 0.055, 0.655)
          await selected(carousel, 1)
          await verifyPlayback(browser, first)
        }
      }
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
