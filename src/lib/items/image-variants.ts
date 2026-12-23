import type { ImageVariants } from '@/lib/items/store'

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
export async function createImageVariants(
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
