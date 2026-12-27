import { randomUUID } from 'node:crypto'
import type { Browser, WebApp } from '@e2e-dev/web'
import type { Locator } from 'e2e'
import { expect } from 'e2e'
import { executeLocalSql } from './local-sql'
import type { SeedItem } from './seed-items'
import { seedItems } from './seed-items'

export interface Media {
  bytes: Uint8Array
  height: number
  type: string
  width: number
}

// Original synthetic fixtures. The first is taller than 2:3, and both
// change color halfway through their loop.
export const tallClip: Media = {
  bytes: Buffer.from(
    'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAM6bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAABdwAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAmR0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAABdwAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAwAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAXcAAAAAAABAAAAAAHcbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAYABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABh21pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAUdzdGJsAAAAt3N0c2QAAAAAAAAAAQAAAKdhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAMABIAAAASAAAAAAAAAABFUxhdmM2My4yNC4xMDAgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALWF2Y0MBQsAK/+EAFmdCwAraXsBEAAADAAQAAAMAIDxImoABAARozg/IAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAADlUAAAAAAAAAGHN0dHMAAAAAAAAAAQAAAAYAABAAAAAAFHN0c3MAAAAAAAAAAQAAAAEAAAAcc3RzYwAAAAAAAAABAAAAAQAAAAYAAAABAAAALHN0c3oAAAAAAAAAAAAAAAYAAAJvAAAACgAAAAoAAAAZAAAACgAAAAoAAAAUc3RjbwAAAAAAAAABAAADagAAAGJ1ZHRhAAAAWm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALWlsc3QAAAAlqXRvbwAAAB1kYXRhAAAAAQAAAABMYXZmNjMuMTYuMTAwAAAACGZyZWUAAAK4bWRhdAAAAlMGBf//T9xF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjUgcjMyMjIgYjM1NjA1YSAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0wIHJlZj0xIGRlYmxvY2s9MDowOjAgYW5hbHlzZT0wOjAgbWU9ZGlhIHN1Ym1lPTAgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MCBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTAgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9MCB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0wIHdlaWdodHA9MCBrZXlpbnQ9MjUwIGtleWludF9taW49NCBzY2VuZWN1dD0wIGludHJhX3JlZnJlc2g9MCByYz1jcmYgbWJ0cmVlPTAgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MACAAAAAFGWIhDoRigACHHHAAECyOAAIE9deAAAABkGaIBCiQAAAAAZBmkAQokAAAAAVQZpgPqNxQABPejgACJDHAAEO7P5/AAAABkGagBCiQAAAAAZBmqAQokA=',
    'base64',
  ),
  height: 48,
  type: 'video/mp4',
  width: 16,
}
// Wider than a phone, so its box fills the carousel from side to side.
export const wideClip: Media = {
  bytes: Buffer.from(
    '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',
    'base64',
  ),
  height: 720,
  type: 'video/mp4',
  width: 1280,
}

interface Arrange {
  app: WebApp
  ownedPaths: string[]
}

/** Seeds an item with its media rows and uploads the files to local R2. */
export async function seedGallery(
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

export const clipState = (browser: Browser, selector: string) =>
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

/** Waits until the clip plays with nothing drawn over it. */
export const verifyPlayback = (browser: Browser, selector: string) =>
  expect
    .poll(() => clipState(browser, selector))
    .toMatchObject({
      controls: false,
      loop: true,
      muted: true,
      playIcon: false,
      playing: true,
    })

export const selected = (carousel: Locator, index: number) =>
  expect(carousel.getByRole('button', `Show file ${index}`)).toHaveAttribute(
    'aria-current',
    'true',
  )

export function swipeLeft(browser: Browser, selector: string, height = 0.5) {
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
