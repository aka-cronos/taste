import type { ImageVariants, OwnerItems, PendingImage } from '@/lib/items/store'

/** What generating variants and placeholders needs from the Cloudflare Images binding. */
export type Images = Pick<ImagesBinding, 'info' | 'input'>

const TRANSFORMED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

// `scale-down` never enlarges an image.
const PREVIEW: ImageTransform = { fit: 'scale-down', width: 600 }
const DISPLAY: ImageTransform = { fit: 'scale-down', height: 2048, width: 2048 }
const PLACEHOLDER: ImageTransform = { fit: 'scale-down', height: 16, width: 16 }

/** Pages carry placeholders inline; 16 px take a few hundred characters. */
const MAX_PLACEHOLDER_LENGTH = 1000

interface StoredImage {
  bytes: ArrayBuffer
  contentType: string | undefined
}

function isTransformed(contentType: string | undefined) {
  return contentType !== undefined && TRANSFORMED_TYPES.has(contentType)
}

interface Size {
  height: number
  width: number
}

function streamOf(bytes: Uint8Array | ArrayBuffer) {
  return new Blob([new Uint8Array(bytes)]).stream()
}

async function sizeOf(
  images: Images,
  bytes: Uint8Array | ArrayBuffer,
): Promise<Size | null> {
  const info = await images.info(streamOf(bytes))
  return 'width' in info ? { height: info.height, width: info.width } : null
}

async function toWebp(
  images: Images,
  bytes: Uint8Array | ArrayBuffer,
  box: ImageTransform,
  { anim = true, quality = 80 }: { anim?: boolean; quality?: number } = {},
) {
  const result = await images
    .input(streamOf(bytes))
    .transform(box)
    .output({ anim, format: 'image/webp', quality })
  return new Uint8Array(await result.response().arrayBuffer())
}

/**
 * The size an image is shown at. EXIF can rotate a photo by a quarter turn:
 * outputs have the turn applied, `info` may not, so follow the output.
 */
function shownSize(original: Size | null, output: Size | null) {
  const turned =
    original &&
    output &&
    (original.width - original.height) * (output.width - output.height) < 0
  return turned ? { height: original.width, width: original.height } : original
}

/**
 * Makes the lighter WebP versions of an image and measures it. A version that
 * would not be smaller than the original is left out. GIFs get none, so they
 * stay animated. Throws when the binding fails, for example once the month's
 * free transformations run out; the image can then be tried again later.
 */
async function createImageVariants(
  images: Images,
  { bytes, contentType }: StoredImage,
): Promise<ImageVariants> {
  const originalBytes = bytes.byteLength
  if (!isTransformed(contentType)) {
    // Nothing to generate, so a size that can't be read is not worth a retry.
    const size = await sizeOf(images, bytes).catch(() => null)
    return { ...size, originalBytes }
  }
  const [original, preview, display] = await Promise.all([
    sizeOf(images, bytes),
    toWebp(images, bytes, PREVIEW),
    toWebp(images, bytes, DISPLAY),
  ])
  const smaller = (variant: Uint8Array) =>
    variant.byteLength < originalBytes ? variant : undefined
  return {
    ...shownSize(original, await sizeOf(images, display)),
    display: smaller(display),
    originalBytes,
    preview: smaller(preview),
  }
}

/**
 * Makes the tiny version of an image that pages show blurred while it loads, as
 * a `data:` URI; of a GIF, its first frame. Null when the type can't be
 * transformed. Throws when the binding fails, like `createImageVariants`.
 */
async function createPlaceholder(
  images: Images,
  { bytes, contentType }: StoredImage,
): Promise<string | null> {
  if (!(isTransformed(contentType) || contentType === 'image/gif')) {
    return null
  }
  const webp = await toWebp(images, bytes, PLACEHOLDER, {
    anim: false,
    quality: 50,
  })
  const uri = `data:image/webp;base64,${btoa(String.fromCharCode(...webp))}`
  return uri.length <= MAX_PLACEHOLDER_LENGTH ? uri : null
}

/** Runs one step for the image at `key`; a failure is logged, not thrown. */
async function attempt<T>(step: string, key: string, run: () => Promise<T>) {
  try {
    return { value: await run() }
  } catch (error) {
    console.error(`Image ${step} failed:`, key, error)
    return null
  }
}

/**
 * Gives stored images the variants and the placeholder they miss, reading each
 * original back from R2 one at a time, since an item's files may not fit in
 * memory together. The two are tried and settled apart, so neither costs the
 * other: what fails stays pending, and the image shows without it. Returns the
 * images with something still pending.
 */
export async function settleImages(
  {
    bucket,
    images,
    items,
  }: {
    bucket: Pick<R2Bucket, 'get'>
    images: Images
    items: Pick<OwnerItems, 'addPlaceholder' | 'addVariants'>
  },
  pending: PendingImage[],
): Promise<PendingImage[]> {
  const failed: PendingImage[] = []
  for (const image of pending) {
    const { key, needsPlaceholder, needsVariants } = image
    // biome-ignore lint/performance/noAwaitInLoops: each image is held in memory with its variants, so take one at a time
    const original = await attempt('read', key, async () => {
      const object = await bucket.get(key)
      if (!object) {
        throw new Error('The original is missing from R2.')
      }
      return {
        bytes: await object.arrayBuffer(),
        contentType: object.httpMetadata?.contentType,
      }
    })
    if (!original) {
      failed.push(image)
      continue
    }
    const stored = original.value
    // Variants first: they also measure the image, which matters more.
    const variants =
      !needsVariants ||
      (await attempt('variants', key, async () =>
        items.addVariants(key, await createImageVariants(images, stored)),
      ))
    const placeholder =
      !needsPlaceholder ||
      (await attempt('placeholder', key, async () =>
        items.addPlaceholder(key, await createPlaceholder(images, stored)),
      ))
    if (!(variants && placeholder)) {
      failed.push(image)
    }
  }
  return failed
}
