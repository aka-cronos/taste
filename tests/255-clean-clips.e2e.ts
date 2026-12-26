import { randomUUID } from 'node:crypto'
import type { Browser, WebApp } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import type { Locator } from 'e2e'
import { expect } from 'e2e'
import { waitForHydration } from './support/hydration'
import { executeLocalSql } from './support/local-sql'
import { ownedInboxWriterTest, ownedTest } from './support/owned'
import { seedItems } from './support/seed-items'

// Two-color loop from the item galleries flow.
const clip = Buffer.from(
  'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAOHbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAB9AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAtZ0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAB9AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAACAAAAASAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAfQAAAQAAABAAAAAAJObWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAUABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAAB+W1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAblzdGJsAAAAwXN0c2QAAAAAAAAAAQAAALFhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAACAAEgBIAAAASAAAAAAAAAABDExhdmMgbGlieDI2NAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAN2F2Y0MBZAAK/+EAGmdkAAqscgRJfiMBEAAAAwAQAAADAKDxIlhGAQAGaOhDjyyL/fj4AAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAAA2kAAAAAAAAABhzdHRzAAAAAAAAAAEAAAAKAAAIAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAWGN0dHMAAAAAAAAACQAAAAEAABAAAAAAAQAAKAAAAAABAAAQAAAAAAEAAAAAAAAAAQAACAAAAAABAAAwAAAAAAEAABAAAAAAAQAAAAAAAAACAAAIAAAAABxzdHNjAAAAAAAAAAEAAAABAAAACgAAAAEAAAA8c3RzegAAAAAAAAAAAAAACgAAAtEAAAAOAAAADQAAAA0AAAANAAAAJQAAABQAAAAQAAAADQAAAA0AAAAUc3RjbwAAAAAAAAABAAADtwAAAD11ZHRhAAAANW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAACGlsc3QAAAAIZnJlZQAAA3FtZGF0AAACrwYF//+r3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NSByMzIyMiBiMzU2MDVhIC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyNSAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTE2IGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDM6MHgxMzMgbWU9dW1oIHN1Ym1lPTEwIHBzeT0xIHBzeV9yZD0xLjAwOjAuMDAgbWl4ZWRfcmVmPTEgbWVfcmFuZ2U9MjQgY2hyb21hX21lPTEgdHJlbGxpcz0yIDh4OGRjdD0xIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9MSBsb29rYWhlYWRfdGhyZWFkcz0xIHNsaWNlZF90aHJlYWRzPTAgbnI9MCBkZWNpbWF0ZT0xIGludGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTggYl9weXJhbWlkPTIgYl9hZGFwdD0yIGJfYmlhcz0wIGRpcmVjdD0zIHdlaWdodGI9MSBvcGVuX2dvcD0wIHdlaWdodHA9MiBrZXlpbnQ9MjUwIGtleWludF9taW49NSBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTYwIHJjPWNyZiBtYnRyZWU9MSBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAABpliIEAAl/+6Mn8yyxbJ9NeploPlacbsHAv4QAAAApBmgiNiH///quAAAAACUGeEEcQQ/81IQAAAAkBnhgmiH//REAAAAAJAZ4YbUh//0RBAAAAIUGaGSk1AgLRMpgQ/9I/P+BTWhYwmWSy5GCz0oBT2Zz98QAAABBBniDFxBH/5ZX2HJSRv0mBAAAADAGeKK2iH//st7icYQAAAAkBnijskh//REAAAAAJAZ4pDJIf/0RA',
  'base64',
)

interface Arrange {
  app: WebApp
  ownedPaths: string[]
}

async function seedClip(
  { app, ownedPaths }: Arrange,
  title: string,
  count = 1,
  status: 'inbox' | 'published' = 'published',
) {
  const id = randomUUID()
  const path = `/items/${id}`
  const keys = Array.from({ length: count }, (_, index) => `${id}-${index}`)
  const width = count === 1 ? 320 : 1280
  const height = (width * 9) / 16
  ownedPaths.push(path)
  await seedItems(app, [
    {
      id,
      image: { key: `${id}-0`, width, height },
      status,
      title,
      type: 'image',
    },
  ])
  await executeLocalSql(
    app,
    `DELETE FROM item_media WHERE item_id = '${id}';
     INSERT INTO item_media (file_key, item_id, position, content_type, width, height)
     VALUES ${keys.map((key, index) => `('${key}', '${id}', ${index}, 'video/mp4', ${width}, ${height})`).join(', ')};`,
  )
  await Promise.all(
    keys.map(async key => {
      const response = await fetch(
        `${app.baseUrl}/cdn-cgi/local/explorer/api/r2/buckets/taste-images/objects/${key}`,
        {
          body: new Uint8Array(clip),
          headers: { 'content-type': 'video/mp4' },
          method: 'PUT',
        },
      )
      expect(response.ok).toBe(true)
      await response.body?.cancel()
    }),
  )
  return { path, title }
}

const pageVideo = 'main video'
const slideVideo = (index: number) => `main [aria-label="${index} of 3"] video`

const clipState = (browser: Browser, selector: string) =>
  browser.evaluate(query => {
    const video = document.querySelector<HTMLVideoElement>(query)
    if (!video) {
      return null
    }
    const control = video.parentElement?.querySelector('button')
    const box = video.getBoundingClientRect()
    const points = [0.02, 0.055, 0.25, 0.5, 0.75, 0.945, 0.98]
    return {
      controls: video.controls,
      firstFrame: video.readyState >= 2 && video.currentTime <= 0.01,
      icon: !!control?.querySelector('svg'),
      clear: points.every(x =>
        points.every(y =>
          control?.contains(
            document.elementFromPoint(
              box.x + box.width * x,
              box.y + box.height * y,
            ),
          ),
        ),
      ),
      paused: video.paused,
      playing: !video.paused && video.currentTime > 0.05,
    }
  }, selector)

const playing = (browser: Browser, selector: string, clear = false) =>
  expect
    .poll(() => clipState(browser, selector))
    .toMatchObject({
      controls: false,
      icon: false,
      playing: true,
      ...(clear ? { clear: true } : {}),
    })

const paused = (browser: Browser, selector: string, firstFrame = false) =>
  expect
    .poll(() => clipState(browser, selector))
    .toMatchObject({
      paused: true,
      icon: true,
      ...(firstFrame ? { firstFrame: true } : {}),
    })

const selected = (files: Locator, index: number) =>
  expect(files.getByRole('button', `Show file ${index}`)).toHaveAttribute(
    'aria-current',
    'true',
  )

async function dragFromEdge(
  browser: Browser,
  index: number,
  from: number,
  to: number,
) {
  const selector = slideVideo(index)
  await playing(browser, selector, true)
  const box = await browser.locator(selector).boundingBox()
  if (!box) {
    throw new Error('Missing clip bounds')
  }
  const y = box.y + box.height / 2
  const x = box.x + box.width * from
  const distance = box.width * (to - from)
  await browser.mouse.move(x, y)
  await browser.mouse.down()
  await browser.mouse.move(x + distance / 2, y)
  await browser.mouse.move(x + distance, y)
  await browser.mouse.up()
}

describe('Clean clips', { session: 'owner' }, () => {
  ownedInboxWriterTest(
    'A playing clip has no native controls or overlay in the drawer, item page and inbox preview, alone or in a carousel',
    async ({ app, browser, ownedPaths, screen }) => {
      const solo = await seedClip({ app, ownedPaths }, 'Standalone loop')
      const gallery = await seedClip({ app, ownedPaths }, 'Carousel loops', 3)
      const inboxSolo = await seedClip(
        { app, ownedPaths },
        'Inbox standalone loop',
        1,
        'inbox',
      )
      const inboxGallery = await seedClip(
        { app, ownedPaths },
        'Inbox carousel loops',
        3,
        'inbox',
      )
      await browser.setViewport({ width: 390, height: 844 })

      for (const item of [solo, gallery]) {
        // biome-ignore lint/performance/noAwaitInLoops: one browser walks the views in order
        await app.open('/')
        await waitForHydration(browser, `a[href="${item.path}"]`)
        await screen.getByRole('link', item.title).tap()
        await playing(
          browser,
          item === solo
            ? '[role="dialog"] video'
            : '[role="dialog"] [aria-label="1 of 3"] video',
          true,
        )
        await app.open(item.path)
        await playing(browser, item === solo ? pageVideo : slideVideo(1), true)
      }

      await app.open('/inbox')
      await waitForHydration(browser, `a[href="${inboxSolo.path}"]`)
      await screen.getByRole('link', inboxSolo.title).tap()
      await playing(browser, '[role="dialog"] video', true)
      await screen.getByRole('button', 'Close').tap()
      const row = screen.getByRole('listitem').filter({
        has: screen.getByRole('link', inboxGallery.title),
      })
      await row.getByRole('link', 'Preview 3 files').tap()
      await playing(
        browser,
        '[role="dialog"] [aria-label="1 of 3"] video',
        true,
      )
    },
  )

  ownedTest(
    'A tap pauses the clip and shows a play icon, and another tap plays it and removes the icon',
    async ({ app, browser, ownedPaths, screen }) => {
      const item = await seedClip({ app, ownedPaths }, 'Tap loop')
      await app.open(item.path)
      await playing(browser, pageVideo)

      await screen.getByRole('button', `Pause ${item.title}`).tap()
      await paused(browser, pageVideo)
      await screen.getByRole('button', `Play ${item.title}`).tap()

      await playing(browser, pageVideo)
    },
  )

  ownedTest(
    'The clip is one focusable control with an accessible name and Enter and Space toggle it',
    async ({ app, browser, ownedPaths, screen }) => {
      const item = await seedClip({ app, ownedPaths }, 'Keyboard loop')
      await app.open(item.path)
      await playing(browser, pageVideo)
      await screen.getByRole('link', 'Gallery').press('Tab')
      const pause = screen.getByRole('button', `Pause ${item.title}`)
      await expect(pause).toHaveCount(1)
      await expect(browser.locator('main button:focus')).toHaveAccessibleName(
        `Pause ${item.title}`,
      )

      await browser.keyboard.press('Enter')
      await paused(browser, pageVideo)
      await expect(browser.locator('main button:focus')).toHaveAccessibleName(
        `Play ${item.title}`,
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

      await playing(browser, pageVideo)
      await expect(browser.locator('main button:focus')).toHaveAccessibleName(
        `Pause ${item.title}`,
      )
    },
  )

  ownedTest(
    'A clip that cannot autoplay shows its first frame and play icon, and a tap plays it',
    async ({ app, browser, ownedPaths, screen }) => {
      const item = await seedClip({ app, ownedPaths }, 'Autoplay fallback loop')
      const play = screen.getByRole('button', `Play ${item.title}`)
      await browser.emulateMedia({ reducedMotion: 'reduce' })
      await app.open(item.path)
      await paused(browser, pageVideo, true)
      await play.tap()
      await playing(browser, pageVideo)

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
      await app.open(item.path)
      await paused(browser, pageVideo, true)
      await play.tap()

      await playing(browser, pageVideo)
    },
  )

  ownedTest(
    'A clip the viewer paused stays paused when its slide comes back',
    async ({ app, browser, ownedPaths, screen }) => {
      const item = await seedClip(
        { app, ownedPaths },
        'Persistent pause loops',
        3,
      )
      await app.open(item.path)
      await playing(browser, slideVideo(1))
      const files = screen.getByRole('region', 'Files')
      const first = files.getByRole('group', '1 of 3')
      await first.getByRole('button', `Pause ${item.title}`).tap()
      await paused(browser, slideVideo(1))

      await files.getByRole('button', 'Next slide').tap()
      await selected(files, 2)
      await playing(browser, slideVideo(2))
      await files.getByRole('button', 'Previous slide').tap()

      await selected(files, 1)
      await expect(
        first.getByRole('button', `Play ${item.title}`),
      ).toBeVisible()
      await paused(browser, slideVideo(1))
    },
  )

  ownedTest(
    'Swipes from either clip edge move the carousel without toggling playback, and arrow keys work from clip focus',
    async ({ app, browser, ownedPaths, screen }) => {
      const item = await seedClip({ app, ownedPaths }, 'Swipe loops', 3)
      await browser.setViewport({ width: 390, height: 844 })
      await app.open(item.path)
      const files = screen.getByRole('region', 'Files')
      const first = files.getByRole('group', '1 of 3')
      const second = files.getByRole('group', '2 of 3')
      await expect(files.getByRole('button', 'Next slide')).toBeEnabled()

      await dragFromEdge(browser, 1, 0.945, 0.345)
      await selected(files, 2)
      await dragFromEdge(browser, 2, 0.055, 0.655)
      await selected(files, 1)
      await playing(browser, slideVideo(1))
      await first.getByRole('button', `Pause ${item.title}`).press('ArrowRight')
      await selected(files, 2)
      await playing(browser, slideVideo(2))
      await second.getByRole('button', `Pause ${item.title}`).press('ArrowLeft')

      await selected(files, 1)
      await playing(browser, slideVideo(1))
    },
  )

  ownedTest(
    'A tap on a clip card opens its item',
    async ({ app, browser, ownedPaths, screen }) => {
      const item = await seedClip({ app, ownedPaths }, 'Card loop')
      await app.open('/')
      await waitForHydration(browser, `a[href="${item.path}"]`)
      const card = screen.getByRole('link', item.title)
      await card.scrollIntoView()
      await playing(browser, `a[href="${item.path}"] video`)
      await expect(card.getByRole('button')).toHaveCount(0)

      await card.tap()

      await expect(screen.getByRole('dialog', item.title)).toBeVisible()
    },
  )
})
