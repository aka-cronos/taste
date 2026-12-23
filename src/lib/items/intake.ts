import type { PublicFetcher } from '@/lib/items/fetch-url'
import {
  fetchPublicUrl,
  publicUrl,
  UnsafeUrlError,
} from '@/lib/items/fetch-url'
import type { Images } from '@/lib/items/image-variants'
import { createImageVariants } from '@/lib/items/image-variants'
import type {
  IntakeField,
  IntakeImageSource,
  IntakeRequest,
  ItemFieldErrors,
} from '@/lib/items/intake-schema'
import {
  IMAGE_ERROR,
  intakeFieldErrors,
  intakeFieldOf,
  intakeRequestSchema,
  isAllowedImageType,
  MAX_IMAGE_BYTES,
} from '@/lib/items/intake-schema'
import { fetchLinkMetadata } from '@/lib/items/link-metadata'
import type { DiscardEntry, OwnerStorage, SavedItem } from '@/lib/items/store'
import { ownerItems } from '@/lib/items/store'
import { sha256Hex } from '@/lib/sha256'

const GIF_SIGNATURE = /^GIF8[79]a$/u
const DISCARDED_MESSAGE =
  'The owner discarded this before, so it was not saved. Skip it — they can allow it again from Discarded in the inbox.'

export type IntakeErrorReason = 'invalid' | 'discarded' | 'unreachable'

export type IntakeErrorDetails =
  | {
      field?: IntakeField
      fieldErrors: ItemFieldErrors
      message: string
      reason: 'invalid'
    }
  | {
      discard: DiscardEntry
      message: string
      reason: 'discarded'
    }
  | {
      field?: IntakeField
      message: string
      reason: 'unreachable'
    }

/**
 * Expected intake failure with a closed reason so entry points map every
 * outcome without leaking internal errors.
 */
export class IntakeError extends Error {
  readonly discard?: DiscardEntry
  readonly field?: IntakeField
  readonly fieldErrors?: ItemFieldErrors
  readonly reason: IntakeErrorReason

  constructor(details: IntakeErrorDetails, options?: ErrorOptions) {
    super(details.message, options)
    this.name = 'IntakeError'
    this.reason = details.reason
    if (details.reason === 'invalid') {
      this.field = details.field
      this.fieldErrors = details.fieldErrors
    } else if (details.reason === 'discarded') {
      this.discard = details.discard
    } else {
      this.field = details.field
    }
  }
}

/** Where the intake saves items, and what makes their image variants. */
export type IntakeStorage = OwnerStorage & { images: Images }

export interface IntakeDeps {
  fetchUrl?: PublicFetcher
  storage: IntakeStorage
}

interface AcquiredImage {
  bytes: Uint8Array
  contentType: string
}

function invalidImageError(message = IMAGE_ERROR, cause?: unknown) {
  return new IntakeError(
    {
      field: 'image',
      fieldErrors: { image: message },
      message,
      reason: 'invalid',
    },
    cause === undefined ? undefined : { cause },
  )
}

function discardedError(discard: DiscardEntry) {
  return new IntakeError({
    discard,
    message: DISCARDED_MESSAGE,
    reason: 'discarded',
  })
}

function hasValidSignature(bytes: Uint8Array, contentType: string) {
  const head = Array.from(bytes.subarray(0, 12))
  if (contentType === 'image/png') {
    return head.slice(0, 8).join() === '137,80,78,71,13,10,26,10'
  }
  if (contentType === 'image/jpeg') {
    return head.slice(0, 3).join() === '255,216,255'
  }
  if (contentType === 'image/gif') {
    return GIF_SIGNATURE.test(new TextDecoder().decode(bytes.subarray(0, 6)))
  }
  if (contentType === 'image/webp') {
    return (
      new TextDecoder().decode(bytes.subarray(0, 4)) === 'RIFF' &&
      new TextDecoder().decode(bytes.subarray(8, 12)) === 'WEBP'
    )
  }
  return false
}

function validateImageBytes({ bytes, contentType }: AcquiredImage) {
  if (
    bytes.byteLength === 0 ||
    bytes.byteLength > MAX_IMAGE_BYTES ||
    !isAllowedImageType(contentType) ||
    !hasValidSignature(bytes, contentType)
  ) {
    throw invalidImageError()
  }
}

function decodeBase64(value: string): Uint8Array {
  try {
    const binary = atob(value)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    return bytes
  } catch (error) {
    throw invalidImageError('Provide a valid base64 image.', error)
  }
}

function toPublicUrl(value: string, field: IntakeField): string {
  try {
    return publicUrl(value).href
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      throw new IntakeError(
        {
          field,
          message: error.message,
          reason: 'unreachable',
        },
        { cause: error },
      )
    }
    throw error
  }
}

async function acquireImage(
  source: IntakeImageSource,
  fetchUrl: PublicFetcher,
): Promise<AcquiredImage> {
  let image: AcquiredImage
  if ('bytes' in source) {
    image = { bytes: source.bytes, contentType: source.contentType }
  } else if ('base64' in source) {
    image = {
      bytes: decodeBase64(source.base64),
      contentType: source.contentType,
    }
  } else {
    const url = toPublicUrl(source.url, 'image')
    try {
      image = await fetchUrl(url, MAX_IMAGE_BYTES)
    } catch (error) {
      throw new IntakeError(
        {
          field: 'image',
          message:
            error instanceof Error
              ? error.message
              : 'The image URL could not be fetched.',
          reason: 'unreachable',
        },
        { cause: error },
      )
    }
  }
  validateImageBytes(image)
  return image
}

async function acquireOptionalCover(
  coverUrl: string | undefined,
  fetchUrl: PublicFetcher,
): Promise<AcquiredImage | undefined> {
  if (!coverUrl) {
    return undefined
  }
  try {
    const cover = await fetchUrl(publicUrl(coverUrl).href, MAX_IMAGE_BYTES)
    validateImageBytes(cover)
    return cover
  } catch {
    // Cover art is optional when the destination or image fails validation.
    return undefined
  }
}

function parseRequest(request: unknown): IntakeRequest {
  const parsed = intakeRequestSchema.safeParse(request)
  if (parsed.success) {
    return parsed.data
  }
  const fieldErrors = intakeFieldErrors(parsed.error)
  const [first] = parsed.error.issues
  const field = intakeFieldOf(first?.path[0])
  throw new IntakeError({
    field,
    fieldErrors,
    message: first?.message ?? 'Invalid item.',
    reason: 'invalid',
  })
}

function resolveSources(req: IntakeRequest) {
  const imageUrl =
    req.type === 'image' && req.image && 'url' in req.image
      ? toPublicUrl(req.image.url, 'image')
      : null
  const sourceUrl = req.sourceUrl
    ? toPublicUrl(req.sourceUrl, 'sourceUrl')
    : imageUrl
  return { imageUrl, sourceUrl }
}

async function rejectIfDiscarded(
  items: ReturnType<typeof ownerItems>,
  discardPolicy: 'clear' | 'reject',
  source: { contentHash: string | null; sourceUrl: string | null },
) {
  if (discardPolicy !== 'reject' || !(source.sourceUrl || source.contentHash)) {
    return
  }
  const discarded = await items.findDiscard(source)
  if (discarded) {
    throw discardedError(discarded)
  }
}

async function enrichLink(
  items: ReturnType<typeof ownerItems>,
  sourceUrl: string,
  fetchUrl: PublicFetcher,
  initial: { description: string; title: string | null },
) {
  // A saved link keeps its metadata, so skip fetching it again.
  if (await items.find({ contentHash: null, sourceUrl })) {
    return { ...initial, image: undefined }
  }
  try {
    const metadata = await fetchLinkMetadata(sourceUrl, fetchUrl)
    const image = await acquireOptionalCover(metadata.coverUrl, fetchUrl)
    return {
      description: initial.description || metadata.description,
      image,
      title: initial.title || metadata.title,
    }
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      throw new IntakeError(
        {
          field: 'sourceUrl',
          message: error.message,
          reason: 'unreachable',
        },
        { cause: error },
      )
    }
    throw error
  }
}

/**
 * Gives a new item its image variants. They are optional: when they fail, the
 * item keeps showing the original and the backfill tries again.
 */
async function withVariants(
  images: Images,
  items: ReturnType<typeof ownerItems>,
  item: SavedItem['item'],
  image: AcquiredImage,
) {
  try {
    const variants = await createImageVariants(images, image)
    return (await items.addVariants(item.id, variants)) ?? item
  } catch (error) {
    console.error('Image variants failed:', item.id, error)
    return item
  }
}

/**
 * Single Item intake for both the web add form and MCP `save_item`.
 * Owns validation, image acquisition, link metadata, source identity,
 * actor-to-status mapping, discard policy, saving through the Item store and
 * the lighter variants of a new item's image.
 */
export async function intakeItem(
  deps: IntakeDeps,
  request: unknown,
): Promise<SavedItem> {
  const req = parseRequest(request)
  const fetchUrl = deps.fetchUrl ?? fetchPublicUrl
  const items = ownerItems(deps.storage)
  const policy =
    req.by === 'agent'
      ? ({ discard: 'reject', origin: 'agent', status: 'inbox' } as const)
      : ({ discard: 'clear', origin: 'manual', status: 'published' } as const)

  const { sourceUrl } = resolveSources(req)
  await rejectIfDiscarded(items, policy.discard, {
    contentHash: null,
    sourceUrl,
  })

  let image: AcquiredImage | undefined
  let title = req.title ?? null
  let description = req.description ?? ''

  if (req.type === 'image' && req.image) {
    image = await acquireImage(req.image, fetchUrl)
  } else if (req.type === 'link' && sourceUrl) {
    ;({ description, image, title } = await enrichLink(
      items,
      sourceUrl,
      fetchUrl,
      { description, title },
    ))
  }

  const contentHash =
    req.type === 'image' && image ? await sha256Hex(image.bytes) : null
  await rejectIfDiscarded(items, policy.discard, {
    contentHash,
    sourceUrl: null,
  })

  const saved = await items.save(
    {
      contentHash,
      creditAuthor: req.creditAuthor ?? null,
      creditUrl: req.creditUrl ?? null,
      description,
      image,
      note: req.note ?? null,
      origin: policy.origin,
      sourceUrl,
      status: policy.status,
      tags: req.tags ?? [],
      title,
      type: req.type,
    },
    policy.discard,
  )
  if ('discarded' in saved) {
    throw discardedError(saved.discarded)
  }
  // Only once the item is new for sure: transformations are metered.
  if (image && !saved.duplicate) {
    const { images } = deps.storage
    return {
      ...saved,
      item: await withVariants(images, items, saved.item, image),
    }
  }
  return saved
}
