import { z } from 'zod'
import { ITEM_TYPES, safeHttpUrl } from '@/lib/items/model'

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_IMAGE_BYTES / 3)
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u

export const IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
] as const

const IMAGE_TYPE_SET = new Set<string>(IMAGE_TYPES)

export type ImageContentType = (typeof IMAGE_TYPES)[number]

export function isAllowedImageType(value: string): value is ImageContentType {
  return IMAGE_TYPE_SET.has(value)
}

export const IMAGE_ERROR = 'Choose a PNG, JPEG, GIF or WebP image up to 10 MB.'
export const GENERIC_SAVE_ERROR = 'Could not save the item. Try again.'
const TEXT_ERROR = 'Item text must be at most 10,000 characters.'
const TAG_ERROR = 'Use up to 50 tags, each at most 100 characters.'
const IMAGE_SOURCE_ERROR =
  'Provide exactly one image source: url, base64 with contentType, or bytes with contentType.'

export const itemTextSchema = z
  .string({ error: TEXT_ERROR })
  .max(10_000, TEXT_ERROR)

export const itemTagsSchema = z
  .array(z.string({ error: TAG_ERROR }).max(100, TAG_ERROR), {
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

const imageContentTypeSchema = z.enum(IMAGE_TYPES, { error: IMAGE_ERROR })

const urlImageSchema = z.strictObject({
  url: z
    .string({ error: 'Invalid URL.' })
    .trim()
    .min(1, 'Invalid URL.')
    .max(10_000, TEXT_ERROR)
    .refine(value => Boolean(safeHttpUrl(value)), 'Invalid URL.'),
})

const base64ImageSchema = z.strictObject({
  base64: z
    .string({ error: 'Provide a valid base64 image.' })
    .min(1, 'Provide a valid base64 image.')
    .max(MAX_BASE64_LENGTH, IMAGE_ERROR)
    .regex(BASE64, 'Provide a valid base64 image.')
    .refine(value => value.length % 4 === 0, 'Provide a valid base64 image.'),
  contentType: imageContentTypeSchema,
})

const bytesImageSchema = z.strictObject({
  bytes: z
    .instanceof(Uint8Array, { error: IMAGE_ERROR })
    .refine(bytes => bytes.byteLength <= MAX_IMAGE_BYTES, IMAGE_ERROR),
  contentType: imageContentTypeSchema,
})

export type IntakeImageSource =
  | z.output<typeof urlImageSchema>
  | z.output<typeof base64ImageSchema>
  | z.output<typeof bytesImageSchema>

function parseImageSource(
  value: unknown,
): { data: IntakeImageSource; ok: true } | { message: string; ok: false } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { message: IMAGE_ERROR, ok: false }
  }
  const keys = Object.keys(value)
  const hasUrl = 'url' in value
  const hasBase64 = 'base64' in value
  const hasBytes = 'bytes' in value
  const count = Number(hasUrl) + Number(hasBase64) + Number(hasBytes)
  if (count !== 1) {
    return { message: IMAGE_SOURCE_ERROR, ok: false }
  }
  let schema: z.ZodType<IntakeImageSource>
  let validKeys: boolean
  if (hasUrl) {
    schema = urlImageSchema
    validKeys = keys.length === 1
  } else {
    schema = hasBase64 ? base64ImageSchema : bytesImageSchema
    validKeys = keys.length === 2 && 'contentType' in value
  }
  if (!validKeys) {
    return { message: IMAGE_SOURCE_ERROR, ok: false }
  }
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    return {
      message: parsed.error.issues[0]?.message ?? IMAGE_ERROR,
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
  image?: IntakeImageSource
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
): IntakeImageSource | undefined {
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
  const parsed = parseImageSource(rawImage)
  if (!parsed.ok) {
    addIssue('image', parsed.message)
    return undefined
  }
  return parsed.data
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

    const sourceUrl = value.sourceUrl?.trim() || undefined
    const note = value.note?.trim() || undefined
    const description = value.description?.trim() ?? ''
    const title = value.title?.trim() || undefined
    const creditAuthor = value.creditAuthor?.trim() || undefined
    const creditUrl = value.creditUrl?.trim() || undefined

    if (value.by === 'agent' && !description) {
      addIssue('description', 'A description is required.')
    }

    const image = validateImageField(value.type, value.image, addIssue)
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
