import type { ImageVariants, OwnerItems, PendingImage } from '@/lib/items/store'

/** What generating variants needs from the Cloudflare Images binding. */
export type Images = Pick<ImagesBinding, 'info' | 'input'>

const TRANSFORMED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

// `scale-down` never enlarges an image.
const PREVIEW: ImageTransform = { fit: 'scale-down', width: 800 }
const DISPLAY: ImageTransform = { fit: 'scale-down', height: 2048, width: 2048 }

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
) {
  const result = await images
    .input(streamOf(bytes))
    .transform(box)
    .output({ anim: true, format: 'image/webp', quality: 80 })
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
  {
    bytes,
    contentType,
  }: { bytes: Uint8Array | ArrayBuffer; contentType: string | undefined },
): Promise<ImageVariants> {
  const originalBytes = bytes.byteLength
  if (!(contentType && TRANSFORMED_TYPES.has(contentType))) {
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
 * Gives stored images their variants, reading each original back from R2 one
 * at a time, since an item's files may not fit in memory together. Variants
 * are optional: an image that fails keeps showing its original and stays
 * pending. Returns those that failed.
 */
export async function settleVariants(
  {
    bucket,
    images,
    items,
  }: {
    bucket: Pick<R2Bucket, 'get'>
    images: Images
    items: Pick<OwnerItems, 'addVariants'>
  },
  pending: PendingImage[],
): Promise<PendingImage[]> {
  const failed: PendingImage[] = []
  for (const image of pending) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: each image is held in memory with its variants, so take one at a time
      const object = await bucket.get(image.key)
      if (!object) {
        throw new Error('The original is missing from R2.')
      }
      const variants = await createImageVariants(images, {
        bytes: await object.arrayBuffer(),
        contentType: object.httpMetadata?.contentType,
      })
      await items.addVariants(image.key, variants)
    } catch (error) {
      console.error('Image variants failed:', image.key, error)
      failed.push(image)
    }
  }
  return failed
}
