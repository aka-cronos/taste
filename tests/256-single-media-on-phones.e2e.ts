import type { Browser } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import type { Media } from './support/item-gallery'
import { seedGallery, wideClip } from './support/item-gallery'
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

const cases = [
  { file: wideImage, name: 'image', selector: 'main article img' },
  { file: wideClip, name: 'clip', selector: 'main article video' },
  {
    file: wideImage,
    name: 'link cover',
    selector: 'main article img',
    sourceUrl: 'https://example.com/wide-cover',
  },
] as const

describe('Single media on its item page', () => {
  for (const { file, name, selector, ...options } of cases) {
    ownedTest(
      `A single wide ${name} fits a phone, and keeps its column beside the text on desktop`,
      { session: 'owner' },
      async ({ app, browser, ownedPaths }) => {
        const { path } = await seedGallery(
          { app, ownedPaths },
          `Wide ${name}`,
          [file],
          options,
        )
        const ratio = Math.round((file.width / file.height) * 100)

        await browser.setViewport({ width: 390, height: 844 })
        await app.open(path)
        await expect
          .poll(() => layout(browser, selector))
          .toMatchObject({
            fileLeft: PADDING,
            fileRight: 390 - PADDING,
            pageWidth: 390,
            ratio,
            textBelow: true,
          })

        await browser.setViewport({ width: 1280, height: 844 })
        await expect
          .poll(() => layout(browser, selector))
          .toMatchObject({
            pageWidth: 1280,
            ratio,
            textBelow: false,
            // The page is 72rem wide and the text column 20rem.
            textLeft: 1280 - 64 - PADDING - 320,
            textWidth: 320,
          })
      },
    )
  }
})
