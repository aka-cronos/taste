import { z } from 'zod'
import { ITEM_TYPES, MAX_TAG_LENGTH, safeHttpUrl } from '@/lib/items/model'

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_VIDEO_BYTES = 15 * 1024 * 1024
/** The most files one item holds. */
export const MAX_MEDIA = 10
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u

export const IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
] as const

const IMAGE_TYPE_SET = new Set<string>(IMAGE_TYPES)

export type ImageContentType = (typeof IMAGE_TYPES)[number]

export const VIDEO_TYPE = 'video/mp4'
export const MEDIA_TYPES = [...IMAGE_TYPES, VIDEO_TYPE] as const

export function isAllowedImageType(value: string): value is ImageContentType {
  return IMAGE_TYPE_SET.has(value)
}

export const IMAGE_ERROR = 'Choose a PNG, JPEG, GIF or WebP image up to 10 MB.'
export const GENERIC_SAVE_ERROR = 'Could not save the item. Try again.'
const TEXT_ERROR = 'Item text must be at most 10,000 characters.'
const TAG_ERROR = `Use up to 50 tags, each at most ${MAX_TAG_LENGTH} characters.`
const IMAGE_SOURCE_ERROR =
  'Provide exactly one image source: url, base64 with contentType, or bytes with contentType.'
export const MEDIA_ERROR =
  'Use a PNG, JPEG, GIF or WebP image up to 10 MB, or an MP4 clip up to 15 MB. For a larger video, save the post as type "link" with its sourceUrl and no media.'
export const MEDIA_COUNT_ERROR = `Send at most ${MAX_MEDIA} media files per item.`

/** What a file field of the request accepts, and what it answers otherwise. */
export interface FileRules {
  base64Error: string
  error: string
  /** The largest file of any accepted type. */
  maxBytes: number
  sourceError: string
  types: readonly string[]
}

/** `image`: one image. */
export const IMAGE_RULES: FileRules = {
  base64Error: 'Provide a valid base64 image.',
  error: IMAGE_ERROR,
  maxBytes: MAX_IMAGE_BYTES,
  sourceError: IMAGE_SOURCE_ERROR,
  types: IMAGE_TYPES,
}

/** Each entry of `media`: an image or a short clip. */
export const MEDIA_RULES: FileRules = {
  base64Error: 'Provide a valid base64 file.',
  error: MEDIA_ERROR,
  maxBytes: MAX_VIDEO_BYTES,
  sourceError:
    'Provide exactly one source: url, base64 with contentType, or bytes with contentType.',
  types: MEDIA_TYPES,
}

/** Names an entry of `media` in its error, counting from 1. */
export function mediaLabel(index: number) {
  return `Media ${index + 1}: `
}

export const itemTextSchema = z
  .string({ error: TEXT_ERROR })
  .trim()
  .max(10_000, TEXT_ERROR)

export const itemTagsSchema = z
  .array(z.string({ error: TAG_ERROR }).max(MAX_TAG_LENGTH, TAG_ERROR), {
    error: TAG_ERROR,
  })
  .max(50, TAG_ERROR)

export const creditUrlSchema = z
  .string({ error: TEXT_ERROR })
  .trim()
  .max(10_000, TEXT_ERROR)
  .refine(
    value => !value || Boolean(safeHttpUrl(value)),
    'Use an http(s) credit URL.',
  )

const urlFileSchema = z.strictObject({
  url: z
    .string({ error: 'Invalid URL.' })
    .trim()
    .min(1, 'Invalid URL.')
    .max(10_000, TEXT_ERROR)
    .refine(value => Boolean(safeHttpUrl(value)), 'Invalid URL.'),
})

function base64FileSchema({ base64Error, error, maxBytes, types }: FileRules) {
  return z.strictObject({
    base64: z
      .string({ error: base64Error })
      .min(1, base64Error)
      .max(4 * Math.ceil(maxBytes / 3), error)
      .regex(BASE64, base64Error)
      .refine(value => value.length % 4 === 0, base64Error),
    contentType: z.enum(types, { error }),
  })
}

function bytesFileSchema({ error, maxBytes, types }: FileRules) {
  return z.strictObject({
    bytes: z
      .instanceof(Uint8Array, { error })
      .refine(bytes => bytes.byteLength <= maxBytes, error),
    contentType: z.enum(types, { error }),
  })
}

export type IntakeFileSource =
  | z.output<typeof urlFileSchema>
  | z.output<ReturnType<typeof base64FileSchema>>
  | z.output<ReturnType<typeof bytesFileSchema>>

function parseFileSource(
  value: unknown,
  rules: FileRules,
): { data: IntakeFileSource; ok: true } | { message: string; ok: false } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { message: rules.error, ok: false }
  }
  const keys = Object.keys(value)
  const hasUrl = 'url' in value
  const hasBase64 = 'base64' in value
  const hasBytes = 'bytes' in value
  const count = Number(hasUrl) + Number(hasBase64) + Number(hasBytes)
  if (count !== 1) {
    return { message: rules.sourceError, ok: false }
  }
  let schema: z.ZodType<IntakeFileSource>
  let validKeys: boolean
  if (hasUrl) {
    schema = urlFileSchema
    validKeys = keys.length === 1
  } else {
    schema = hasBase64 ? base64FileSchema(rules) : bytesFileSchema(rules)
    validKeys = keys.length === 2 && 'contentType' in value
  }
  if (!validKeys) {
    return { message: rules.sourceError, ok: false }
  }
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    return {
      message: parsed.error.issues[0]?.message ?? rules.error,
      ok: false,
    }
  }
  return { data: parsed.data, ok: true }
}

const rawIntakeRequestSchema = z.strictObject({
  by: z.enum(['owner', 'agent'], { error: 'Invalid saver.' }),
  creditAuthor: itemTextSchema.optional(),
  creditUrl: creditUrlSchema.optional(),
  description: itemTextSchema.optional(),
  image: z.unknown().optional(),
  media: z.unknown().optional(),
  note: itemTextSchema.optional(),
  sourceUrl: itemTextSchema.optional(),
  tags: itemTagsSchema.optional(),
  title: itemTextSchema.optional(),
  type: z.enum(ITEM_TYPES, { error: 'Invalid item type.' }),
})

export type IntakeActor = 'owner' | 'agent'

export interface IntakeRequest {
  by: IntakeActor
  creditAuthor?: string
  creditUrl?: string
  description?: string
  /** Shorthand for `media` with one image, on image items. */
  image?: IntakeFileSource
  /** The files of an image or link item, in order; the first is the cover. */
  media?: IntakeFileSource[]
  note?: string
  sourceUrl?: string
  tags?: string[]
  title?: string
  type: (typeof ITEM_TYPES)[number]
}

export type IntakeField = keyof IntakeRequest

function validateImageField(
  type: IntakeRequest['type'],
  rawImage: unknown,
  addIssue: (field: IntakeField, message: string) => void,
): IntakeFileSource | undefined {
  if (type !== 'image') {
    if (rawImage !== undefined) {
      addIssue('image', 'Image inputs are only supported for image items.')
    }
    return undefined
  }
  if (rawImage === undefined) {
    addIssue('image', 'Choose an image first.')
    return undefined
  }
  const parsed = parseFileSource(rawImage, IMAGE_RULES)
  if (!parsed.ok) {
    addIssue('image', parsed.message)
    return undefined
  }
  return parsed.data
}

/** An empty list is no list, so the item falls back to the rules without one. */
function hasMedia(rawMedia: unknown) {
  return !(
    rawMedia === undefined ||
    (Array.isArray(rawMedia) && rawMedia.length === 0)
  )
}

function validateMediaField(
  type: IntakeRequest['type'],
  rawMedia: unknown,
  rawImage: unknown,
  addIssue: (field: IntakeField, message: string) => void,
): IntakeFileSource[] | undefined {
  if (type === 'note') {
    addIssue('media', 'Media is only supported for image and link items.')
    return undefined
  }
  if (rawImage !== undefined) {
    addIssue('media', 'Send either media or a single image, not both.')
    return undefined
  }
  if (!Array.isArray(rawMedia)) {
    addIssue('media', 'Send media as a list of files.')
    return undefined
  }
  if (rawMedia.length > MAX_MEDIA) {
    addIssue('media', MEDIA_COUNT_ERROR)
    return undefined
  }
  const media: IntakeFileSource[] = []
  for (const [index, entry] of rawMedia.entries()) {
    const parsed = parseFileSource(entry, MEDIA_RULES)
    if (!parsed.ok) {
      addIssue('media', `${mediaLabel(index)}${parsed.message}`)
      return undefined
    }
    media.push(parsed.data)
  }
  return media
}

function validateTypeRules(
  type: IntakeRequest['type'],
  sourceUrl: string | undefined,
  note: string | undefined,
  addIssue: (field: IntakeField, message: string) => void,
) {
  if (type === 'link') {
    if (!sourceUrl) {
      addIssue('sourceUrl', 'Paste a URL first.')
    } else if (!safeHttpUrl(sourceUrl)) {
      addIssue('sourceUrl', 'Invalid URL.')
    }
    return
  }
  if (type === 'image') {
    if (sourceUrl && !safeHttpUrl(sourceUrl)) {
      addIssue('sourceUrl', 'Invalid URL.')
    }
    return
  }
  if (sourceUrl) {
    addIssue(
      'sourceUrl',
      'Notes cannot have a source URL. Use creditUrl to cite a source.',
    )
  }
  if (!note) {
    addIssue('note', 'Write a note first.')
  }
}

export const intakeRequestSchema = rawIntakeRequestSchema.transform(
  (value, ctx): IntakeRequest => {
    const addIssue = (field: IntakeField, message: string) =>
      ctx.addIssue({ code: 'custom', message, path: [field] })

    const sourceUrl = value.sourceUrl || undefined
    const note = value.note || undefined
    const description = value.description ?? ''
    const title = value.title || undefined
    const creditAuthor = value.creditAuthor || undefined
    const creditUrl = value.creditUrl || undefined

    if (value.by === 'agent' && !description) {
      addIssue('description', 'A description is required.')
    }

    const listed = hasMedia(value.media)
    const media = listed
      ? validateMediaField(value.type, value.media, value.image, addIssue)
      : undefined
    const image = listed
      ? undefined
      : validateImageField(value.type, value.image, addIssue)
    validateTypeRules(value.type, sourceUrl, note, addIssue)

    if (ctx.issues.length > 0) {
      return z.NEVER
    }

    return {
      by: value.by,
      creditAuthor,
      creditUrl,
      description,
      image,
      media,
      note,
      sourceUrl,
      tags: value.tags,
      title,
      type: value.type,
    }
  },
)

const INTAKE_FIELDS: Readonly<Record<string, IntakeField>> = {
  by: 'by',
  creditAuthor: 'creditAuthor',
  creditUrl: 'creditUrl',
  description: 'description',
  image: 'image',
  media: 'media',
  note: 'note',
  sourceUrl: 'sourceUrl',
  tags: 'tags',
  title: 'title',
  type: 'type',
}

export function intakeFieldOf(key: PropertyKey | undefined): IntakeField {
  return (typeof key === 'string' ? INTAKE_FIELDS[key] : undefined) ?? 'type'
}

export type ItemFieldErrors = Partial<Record<IntakeField, string>>

export function intakeFieldErrors(error: z.ZodError): ItemFieldErrors {
  const errors: ItemFieldErrors = {}
  for (const issue of error.issues) {
    const field = intakeFieldOf(issue.path[0])
    errors[field] ??= issue.message
  }
  return errors
}

export function splitTagInput(value: string) {
  return value
    .split(',')
    .map(tag => tag.trim())
    .filter(Boolean)
}

export function isAllowedImageFile(file: File | undefined) {
  return Boolean(
    file && file.size <= MAX_IMAGE_BYTES && isAllowedImageType(file.type),
  )
}

export const itemFormSchema = z
  .object({
    description: z.string(),
    image: z.file().optional(),
    note: z.string(),
    sourceUrl: z.string(),
    tags: z.string(),
    type: z.enum(ITEM_TYPES),
  })
  .transform((value, ctx) => {
    if (value.image && value.image.size > MAX_IMAGE_BYTES) {
      ctx.addIssue({
        code: 'custom',
        message: IMAGE_ERROR,
        path: ['image'],
      })
      return z.NEVER
    }
    const parsed = intakeRequestSchema.safeParse({
      by: 'owner',
      description: value.description,
      image: value.image
        ? { bytes: new Uint8Array(0), contentType: value.image.type }
        : undefined,
      note: value.note,
      sourceUrl: value.sourceUrl,
      tags: splitTagInput(value.tags),
      type: value.type,
    })
    if (!parsed.success) {
      ctx.issues.push(
        ...parsed.error.issues.map(issue => ({
          code: 'custom' as const,
          input: value,
          message: issue.message,
          path: issue.path,
        })),
      )
      return z.NEVER
    }
    return parsed.data
  })

export type ItemFormValues = z.input<typeof itemFormSchema>
