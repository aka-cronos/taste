import { editItemSchema } from '@/lib/items/edit-input'
import { publicUrl } from '@/lib/items/fetch-url'
import type { ItemInput } from '@/lib/items/input'
import { itemInputSchema } from '@/lib/items/input'
import type { StoredImage } from '@/lib/items/link-metadata'
import { fetchLinkMetadata, validateImage } from '@/lib/items/link-metadata'
import type { ItemOrigin, ItemType } from '@/lib/items/model'
import type {
  DiscardEntry,
  ItemSource,
  OwnerItems,
  OwnerStorage,
  SavedItem,
} from '@/lib/items/store'
import { ownerItems } from '@/lib/items/store'

export type IngestInput = Omit<ItemInput, 'image'> & {
  image?: StoredImage
  creditAuthor?: string
  creditUrl?: string
}

/** Thrown when an agent saves a source the owner discarded before. */
export class DiscardedSourceError extends Error {
  readonly entry: DiscardEntry

  constructor(entry: DiscardEntry) {
    super(
      'The owner discarded this before, so it was not saved. They can allow it again from Discarded in the inbox.',
    )
    this.name = 'DiscardedSourceError'
    this.entry = entry
  }
}

function validateInput(input: IngestInput) {
  const result = itemInputSchema.safeParse({
    ...input,
    image: input.image
      ? new File([new Uint8Array(input.image.bytes)], 'image', {
          type: input.image.contentType,
        })
      : undefined,
  })
  if (!result.success) {
    throw new Error(result.error.issues[0]?.message)
  }
  creditValue('creditAuthor', input.creditAuthor)
  creditValue('creditUrl', input.creditUrl)
  if (input.image) {
    validateImage(input.image)
  }
}

function creditValue(
  field: 'creditAuthor' | 'creditUrl',
  value: string | undefined,
) {
  return editItemSchema.shape[field].parse(value ?? '') || null
}

async function originalImageHash(
  type: ItemType,
  image: StoredImage | undefined,
) {
  if (type !== 'image' || !image) {
    return null
  }
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new Uint8Array(image.bytes),
  )
  return Array.from(new Uint8Array(digest), byte =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

/** Agents may not save what the owner discarded. */
async function rejectDiscarded(
  items: OwnerItems,
  origin: ItemOrigin,
  source: ItemSource,
) {
  const entry = origin === 'agent' ? await items.findDiscard(source) : null
  if (entry) {
    throw new DiscardedSourceError(entry)
  }
}

/**
 * Saves an item, or returns the existing one with merged tags when its source
 * URL or original image is already saved. An agent saving a source the owner
 * discarded gets a DiscardedSourceError; the owner adding it by hand saves it,
 * which removes the discard entry.
 */
export async function ingestItem(
  storage: OwnerStorage,
  input: IngestInput,
): Promise<SavedItem> {
  validateInput(input)
  const items = ownerItems(storage)
  const sourceUrl = input.sourceUrl ? publicUrl(input.sourceUrl).href : null
  let { image } = input
  let title = input.title?.trim() || null
  let description = input.description?.trim() ?? ''
  await rejectDiscarded(items, input.origin, { contentHash: null, sourceUrl })
  // A saved link keeps its metadata, so skip fetching it again.
  const existing = sourceUrl
    ? await items.find({ contentHash: null, sourceUrl })
    : null
  if (input.type === 'link' && !existing) {
    const metadata = await fetchLinkMetadata(sourceUrl as string)
    ;({ image } = metadata)
    title ||= metadata.title
    description ||= metadata.description
  }
  const contentHash = await originalImageHash(input.type, image)
  await rejectDiscarded(items, input.origin, { contentHash, sourceUrl: null })
  return items.save({
    contentHash,
    creditAuthor: creditValue('creditAuthor', input.creditAuthor),
    creditUrl: creditValue('creditUrl', input.creditUrl),
    description,
    image,
    note: input.note?.trim() || null,
    origin: input.origin,
    sourceUrl,
    status: input.status,
    tags: input.tags ?? [],
    title,
    type: input.type,
  })
}
