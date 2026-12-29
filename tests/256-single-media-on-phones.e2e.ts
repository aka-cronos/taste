import type { Browser } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import type { Media } from './support/item-gallery'
import { seedGallery, selected, wideClip } from './support/item-gallery'
import { ownedTest } from './support/owned'

const wideImage: Media = {
  bytes: new TextEncoder().encode(
    '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="540"><rect width="720" height="540" fill="#1e4550"/><circle cx="360" cy="270" r="180" fill="#fac76b"/></svg>',
  ),
  height: 540,
  type: 'image/svg+xml',
  width: 720,
}

/** The page's side padding, `px-4`. */
const PADDING = 16

/** Where the file and the text beside or under it are, in whole pixels. */
const layout = (browser: Browser, selector: string) =>
  browser.evaluate(query => {
    const file = document.querySelector(query)?.getBoundingClientRect()
    const text = document
      .querySelector('main article > :last-child')
      ?.getBoundingClientRect()
    if (!(file && text)) {
      return null
    }
    return {
      fileLeft: Math.round(file.left),
      fileRight: Math.round(file.right),
      pageWidth: document.documentElement.scrollWidth,
      ratio: Math.round((file.width / file.height) * 100),
      textBelow: text.top >= file.bottom,
      textLeft: Math.round(text.left),
      textWidth: Math.round(text.width),
    }
  }, selector)

describe('Single media on its item page', { session: 'owner' }, () => {
  ownedTest(
    'Repro #256: a single 720x540 image fits inside the 358 px grid on a 390 px phone',
    async ({ app, browser, ownedPaths }) => {
      const { path } = await seedGallery({ app, ownedPaths }, 'Repro 720x540', [
        wideImage,
      ])

      await browser.setViewport({ width: 390, height: 844 })
      await app.open(path)

      await expect
        .poll(() => layout(browser, 'main article img'))
        .toMatchObject({
          fileLeft: PADDING,
          fileRight: 390 - PADDING,
          pageWidth: 390,
          ratio: 133,
          textBelow: true,
        })
    },
  )

  ownedTest(
    'On a phone viewport (e.g. 390 px wide), opening /items/<id> for an item with a single wide image or clip keeps the media container and document width within the viewport (no horizontal overflow or sideways scroll)',
    async ({ app, browser, ownedPaths }) => {
      const [imageItem, clipItem, linkItem] = await Promise.all([
        seedGallery({ app, ownedPaths }, 'Wide image', [wideImage]),
        seedGallery({ app, ownedPaths }, 'Wide clip', [wideClip]),
        seedGallery({ app, ownedPaths }, 'Wide link cover', [wideImage], {
          sourceUrl: 'https://example.com/wide-cover',
        }),
      ])

      await browser.setViewport({ width: 390, height: 844 })

      await app.open(imageItem.path)
      await expect
        .poll(() => layout(browser, 'main article img'))
        .toMatchObject({
          fileLeft: PADDING,
          fileRight: 390 - PADDING,
          pageWidth: 390,
          ratio: 133,
          textBelow: true,
        })

      await app.open(clipItem.path)
      await expect
        .poll(() => layout(browser, 'main article video'))
        .toMatchObject({
          fileLeft: PADDING,
          fileRight: 390 - PADDING,
          pageWidth: 390,
          ratio: 178,
          textBelow: true,
        })

      await app.open(linkItem.path)
      await expect
        .poll(() => layout(browser, 'main article img'))
        .toMatchObject({
          fileLeft: PADDING,
          fileRight: 390 - PADDING,
          pageWidth: 390,
          ratio: 133,
          textBelow: true,
        })
    },
  )

  ownedTest(
    'Multi-media items and desktop layouts (lg and above) keep their existing proportions and two-column grid',
    async ({ app, browser, ownedPaths, screen }) => {
      const [carousel, imageItem, clipItem, linkItem] = await Promise.all([
        seedGallery({ app, ownedPaths }, 'Wide carousel', [
          wideImage,
          wideClip,
        ]),
        seedGallery({ app, ownedPaths }, 'Desktop wide image', [wideImage]),
        seedGallery({ app, ownedPaths }, 'Desktop wide clip', [wideClip]),
        seedGallery(
          { app, ownedPaths },
          'Desktop wide link cover',
          [wideImage],
          { sourceUrl: 'https://example.com/wide-cover' },
        ),
      ])

      await browser.setViewport({ width: 390, height: 844 })
      await app.open(carousel.path)
      await selected(screen.getByRole('region', 'Files'), 1)
      await expect
        .poll(() => layout(browser, 'main article img'))
        .toMatchObject({
          fileLeft: PADDING,
          fileRight: 390 - PADDING,
          pageWidth: 390,
          ratio: 133,
          textBelow: true,
        })

      await browser.setViewport({ width: 1280, height: 844 })
      await expect
        .poll(() => layout(browser, 'main article img'))
        .toMatchObject({
          pageWidth: 1280,
          ratio: 133,
          textBelow: false,
          // The page is 72rem wide and the text column 20rem.
          textLeft: 1280 - 64 - PADDING - 320,
          textWidth: 320,
        })

      await app.open(imageItem.path)
      await expect
        .poll(() => layout(browser, 'main article img'))
        .toMatchObject({
          pageWidth: 1280,
          ratio: 133,
          textBelow: false,
          textLeft: 1280 - 64 - PADDING - 320,
          textWidth: 320,
        })

      await app.open(clipItem.path)
      await expect
        .poll(() => layout(browser, 'main article video'))
        .toMatchObject({
          pageWidth: 1280,
          ratio: 178,
          textBelow: false,
          textLeft: 1280 - 64 - PADDING - 320,
          textWidth: 320,
        })

      await app.open(linkItem.path)
      await expect
        .poll(() => layout(browser, 'main article img'))
        .toMatchObject({
          pageWidth: 1280,
          ratio: 133,
          textBelow: false,
          textLeft: 1280 - 64 - PADDING - 320,
          textWidth: 320,
        })
    },
  )
})
