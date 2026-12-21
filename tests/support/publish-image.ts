import type { WebFixtures } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'
import { expect } from 'e2e'

type Ui = Pick<TestFixtures & WebFixtures, 'app' | 'browser' | 'screen'>

/** A PNG drawn at a given size, or the exact bytes of a file. */
type ImageSource =
  | { height: number; width: number }
  | { bytes: readonly number[]; mime: string }

/**
 * Publishes an image through the add dialog, with `label` as its description,
 * and returns the item's detail path read from its gallery link. A drawn PNG
 * carries the label, so each label gives a distinct image; fixed `bytes` are
 * a duplicate while an item with them exists. The caller owns the item:
 * register the path for cleanup (`ownedPaths` in `./owned.ts`).
 */
export const publishImage = async (
  { app, browser, screen }: Ui,
  label: string,
  source: ImageSource,
) => {
  await app.open('/?add=true')
  const dialog = screen.getByRole('dialog', 'Add item')
  await dialog.waitFor()
  await dialog
    .getByRole('group', 'Item type')
    .getByRole('button', 'Image')
    .tap()

  await browser.evaluate(
    async ({ image, text }) => {
      const draw = async (width: number, height: number) => {
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          throw new Error('Could not get 2D canvas context')
        }
        // Detailed enough for a large PNG to shrink as WebP.
        const gradient = ctx.createLinearGradient(0, 0, width, height)
        gradient.addColorStop(0, '#c2410c')
        gradient.addColorStop(0.5, '#0f766e')
        gradient.addColorStop(1, '#1d4ed8')
        ctx.fillStyle = gradient
        ctx.fillRect(0, 0, width, height)
        for (let i = 0; i < 40; i += 1) {
          ctx.fillStyle =
            i % 2 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.18)'
          ctx.fillRect(i * 55, (i * 37) % Math.max(1, height - 180), 160, 160)
        }
        ctx.fillStyle = '#ffffff'
        ctx.font = `bold ${Math.max(16, Math.round(width / 33))}px sans-serif`
        ctx.fillText(text, 8, Math.floor(height / 2), width - 16)
        return await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            value =>
              value
                ? resolve(value)
                : reject(new Error('toBlob returned null')),
            'image/png',
          )
        })
      }
      const blob =
        'bytes' in image
          ? new Blob([new Uint8Array(image.bytes)], { type: image.mime })
          : await draw(image.width, image.height)
      const file = new File([blob], `${text}.${blob.type.split('/')[1]}`, {
        type: blob.type,
      })
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(file)
      const button = [...document.querySelectorAll('button')].find(
        b => b.textContent === 'Drop an image here or choose a file',
      )
      if (!button) {
        throw new Error('Image drop zone is missing')
      }
      for (const type of ['dragover', 'drop']) {
        button.dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer,
          }),
        )
      }
      return true
    },
    { image: source, text: label },
  )

  await expect(dialog.getByRole('img', 'Selected upload preview')).toBeVisible()
  await dialog.getByRole('textbox', 'Description').fill(label)
  await dialog.getByRole('button', 'Publish item').tap()
  await dialog.waitFor({ state: 'hidden' })
  const path = await screen.getByRole('link', label).getAttribute('href')
  if (!path) {
    throw new Error(`Published image "${label}" has no detail link`)
  }
  return path
}
