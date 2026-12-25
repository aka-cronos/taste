import type { PublicFetcher } from '@/lib/items/fetch-url'
import {
  fetchPublicUrl,
  publicUrl,
  TooLargeError,
  UnsafeUrlError,
} from '@/lib/items/fetch-url'
import type { Images } from '@/lib/items/image-variants'
import { settleImages } from '@/lib/items/image-variants'
import type {
  FileRules,
  IntakeField,
  IntakeFileSource,
  IntakeRequest,
  ItemFieldErrors,
} from '@/lib/items/intake-schema'
import {
  IMAGE_RULES,
  intakeFieldErrors,
  intakeFieldOf,
  intakeRequestSchema,
  MAX_IMAGE_BYTES,
  MAX_MEDIA,
  MAX_VIDEO_BYTES,
  MEDIA_RULES,
  mediaLabel,
  VIDEO_TYPE,
} from '@/lib/items/intake-schema'
import { fetchLinkMetadata } from '@/lib/items/link-metadata'
import { isMp4, mp4Size } from '@/lib/items/mp4'
import type {
  DiscardEntry,
  ItemSource,
  NewItem,
  NewItemMedia,
  OwnerStorage,
  SavedItem,
} from '@/lib/items/store'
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
export type IntakeStorage = OwnerStorage & {
  bucket: Pick<R2Bucket, 'get'>
  images: Images
}

export interface IntakeDeps {
  fetchUrl?: PublicFetcher
  storage: IntakeStorage
}

interface AcquiredFile {
  bytes: Uint8Array
  contentType: string
}

/** A file the request asks for, and how to report what is wrong with it. */
interface RequestedFile {
  field: 'image' | 'media'
  /** Starts every error, to tell the files of a list apart. */
  label: string
  rules: FileRules
  source: IntakeFileSource
}

function requestedFiles({ image, media }: IntakeRequest): RequestedFile[] {
  if (media) {
    return media.map((source, index) => ({
      field: 'media',
      label: mediaLabel(index),
      rules: MEDIA_RULES,
      source,
    }))
  }
  return image
    ? [{ field: 'image', label: '', rules: IMAGE_RULES, source: image }]
    : []
}

function invalidFileError(
  { field, label, rules }: RequestedFile,
  reason = rules.error,
  cause?: unknown,
) {
  const message = `${label}${reason}`
  return new IntakeError(
    { field, fieldErrors: { [field]: message }, message, reason: 'invalid' },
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
  return contentType === VIDEO_TYPE && isMp4(bytes)
}

function isAcceptedFile(
  { bytes, contentType }: AcquiredFile,
  { types }: FileRules,
) {
  const limit = contentType === VIDEO_TYPE ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES
  return (
    bytes.byteLength > 0 &&
    bytes.byteLength <= limit &&
    types.includes(contentType) &&
    hasValidSignature(bytes, contentType)
  )
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function toPublicUrl(value: string, field: IntakeField, label = ''): string {
  try {
    return publicUrl(value).href
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      throw new IntakeError(
        {
          field,
          message: `${label}${error.message}`,
          reason: 'unreachable',
        },
        { cause: error },
      )
    }
    throw error
  }
}

async function acquireFile(
  file: RequestedFile,
  fetchUrl: PublicFetcher,
): Promise<AcquiredFile> {
  const { field, label, rules, source } = file
  let acquired: AcquiredFile
  if ('bytes' in source) {
    acquired = source
  } else if ('base64' in source) {
    try {
      acquired = {
        bytes: decodeBase64(source.base64),
        contentType: source.contentType,
      }
    } catch (error) {
      throw invalidFileError(file, rules.base64Error, error)
    }
  } else {
    const url = toPublicUrl(source.url, field, label)
    try {
      acquired = await fetchUrl(url, rules.maxBytes)
    } catch (error) {
      if (error instanceof TooLargeError) {
        throw invalidFileError(file, rules.error, error)
      }
      const reason =
        error instanceof Error
          ? error.message
          : `The ${field} URL could not be fetched.`
      throw new IntakeError(
        { field, message: `${label}${reason}`, reason: 'unreachable' },
        { cause: error },
      )
    }
  }
  if (!isAcceptedFile(acquired, rules)) {
    throw invalidFileError(file)
  }
  return acquired
}

async function acquireOptionalCover(
  coverUrl: string | undefined,
  fetchUrl: PublicFetcher,
): Promise<AcquiredFile | undefined> {
  if (!coverUrl) {
    return undefined
  }
  try {
    const cover = await fetchUrl(publicUrl(coverUrl).href, MAX_IMAGE_BYTES)
    return isAcceptedFile(cover, IMAGE_RULES) ? cover : undefined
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

/** An image saved without a source URL has its cover's own URL, if any. */
function resolveSourceUrl(req: IntakeRequest, files: RequestedFile[]) {
  if (req.sourceUrl) {
    return toPublicUrl(req.sourceUrl, 'sourceUrl')
  }
  const [cover] = files
  return req.type === 'image' && cover && 'url' in cover.source
    ? toPublicUrl(cover.source.url, cover.field, cover.label)
    : null
}

async function rejectIfDiscarded(
  items: ReturnType<typeof ownerItems>,
  discardPolicy: 'clear' | 'reject',
  source: ItemSource,
) {
  if (
    discardPolicy !== 'reject' ||
    !(source.sourceUrl || source.contentHashes.length)
  ) {
    return
  }
  const discarded = await items.findDiscard(source)
  if (discarded) {
    throw discardedError(discarded)
  }
}

/**
 * Acquires the requested files one at a time, each when the Item store asks
 * for it: ten files can be larger than a Worker's memory. The first invalid or
 * discarded one ends the save.
 */
async function* acquireMedia(
  files: RequestedFile[],
  fetchUrl: PublicFetcher,
  rejectDiscarded: (contentHash: string) => Promise<void>,
): AsyncGenerator<NewItemMedia> {
  for (const file of files) {
    // biome-ignore lint/performance/noAwaitInLoops: one file in memory at a time
    const { bytes, contentType } = await acquireFile(file, fetchUrl)
    const contentHash = await sha256Hex(bytes)
    await rejectDiscarded(contentHash)
    yield {
      bytes,
      contentHash,
      contentType,
      ...(contentType === VIDEO_TYPE ? mp4Size(bytes) : null),
    }
  }
}

async function enrichLink(
  items: ReturnType<typeof ownerItems>,
  sourceUrl: string,
  fetchUrl: PublicFetcher,
  initial: { description: string; title: string | null },
  wantsCover: boolean,
) {
  // A saved link keeps its metadata, so skip fetching it again.
  if (await items.find({ contentHashes: [], sourceUrl })) {
    return { ...initial, cover: undefined }
  }
  try {
    const metadata = await fetchLinkMetadata(sourceUrl, fetchUrl)
    return {
      cover: wantsCover
        ? await acquireOptionalCover(metadata.coverUrl, fetchUrl)
        : undefined,
      description: initial.description || metadata.description,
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

/** Gives a new item's images variants and placeholders, as far as it works. */
async function withSettledImages(
  { bucket, images }: IntakeStorage,
  items: ReturnType<typeof ownerItems>,
  item: SavedItem['item'],
) {
  try {
    const pending = await items.pendingImages({
      itemId: item.id,
      limit: MAX_MEDIA,
    })
    await settleImages({ bucket, images, items }, pending)
    return (await items.get(item.id)) ?? item
  } catch (error) {
    // The item is saved; the backfill picks up what is left.
    console.error('Settling images failed:', item.id, error)
    return item
  }
}

/**
 * Single Item intake for both the web add form and MCP `save_item`.
 * Owns validation, media acquisition, link metadata, source identity,
 * actor-to-status mapping, discard policy, saving through the Item store and
 * the lighter variants and placeholders of a new item's images.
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

  const files = requestedFiles(req)
  const sourceUrl = resolveSourceUrl(req, files)
  await rejectIfDiscarded(items, policy.discard, {
    contentHashes: [],
    sourceUrl,
  })

  let media: NewItem['media'] = acquireMedia(files, fetchUrl, contentHash =>
    rejectIfDiscarded(items, policy.discard, {
      contentHashes: [contentHash],
      sourceUrl: null,
    }),
  )
  let title = req.title ?? null
  let description = req.description ?? ''
  if (req.type === 'link' && sourceUrl) {
    const link = await enrichLink(
      items,
      sourceUrl,
      fetchUrl,
      { description, title },
      files.length === 0,
    )
    ;({ description, title } = link)
    if (link.cover) {
      // Many pages share a cover, so its hash does not identify this one.
      media = [{ ...link.cover, contentHash: null }]
    }
  }

  const saved = await items.save(
    {
      creditAuthor: req.creditAuthor ?? null,
      creditUrl: req.creditUrl ?? null,
      description,
      media,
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
  return saved.duplicate || !saved.item.image
    ? saved
    : {
        ...saved,
        item: await withSettledImages(deps.storage, items, saved.item),
      }
}
