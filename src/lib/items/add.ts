import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { requireOwner } from '@/lib/auth/session'
import { fetchPublicUrl } from '@/lib/items/fetch-url'
import { IntakeError, intakeItem } from '@/lib/items/intake'
import type { ItemFieldErrors } from '@/lib/items/intake-schema'
import { GENERIC_SAVE_ERROR } from '@/lib/items/intake-schema'
import { splitTagInput } from '@/lib/items/model'
import type { SavedItem } from '@/lib/items/store'

async function formToRequest(form: FormData) {
  const field = (name: string) => {
    const value = form.get(name)
    return value === null ? undefined : value
  }
  const rawTags = field('tags')
  const rawImage = field('image')
  const image =
    rawImage instanceof File
      ? {
          bytes: new Uint8Array(await rawImage.arrayBuffer()),
          contentType: rawImage.type,
        }
      : rawImage
  return {
    by: 'owner' as const,
    description: field('description'),
    image,
    note: field('note'),
    sourceUrl: field('sourceUrl'),
    tags: typeof rawTags === 'string' ? splitTagInput(rawTags) : rawTags,
    type: field('type'),
  }
}

export const addManualItem = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: FormData) => {
    if (!(input instanceof FormData)) {
      throw new Error('Expected an item form.')
    }
    return input
  })
  .handler(
    async ({ data }): Promise<SavedItem | { fieldErrors: ItemFieldErrors }> => {
      try {
        return await intakeItem(
          {
            fetchUrl: fetchPublicUrl,
            storage: { bucket: env.BUCKET, db: env.DB, images: env.IMAGES },
          },
          await formToRequest(data),
        )
      } catch (error) {
        if (error instanceof IntakeError) {
          if (error.reason === 'invalid' && error.fieldErrors) {
            return { fieldErrors: error.fieldErrors }
          }
          // biome-ignore lint/style/useErrorCause: return a plain user-facing message across the server-function boundary
          throw new Error(error.message)
        }
        console.error('Manual item intake failed:', error)
        // biome-ignore lint/style/useErrorCause: intentionally hide internal error details from callers
        throw new Error(GENERIC_SAVE_ERROR)
      }
    },
  )
