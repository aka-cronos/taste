import { randomUUID } from 'node:crypto'

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1kAAAAASUVORK5CYII=',
  'base64',
)
const gif = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64',
)
const mp4 = Buffer.from(
  'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAM7bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAF3AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAmV0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAF3AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAABdwAAAAAAABAAAAAAHdbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAABgABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABiG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAUhzdGJsAAAAuHN0c2QAAAAAAAAAAQAAAKhhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFUxhdmM2My4yNC4xMDAgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALmF2Y0MBQsAK/+EAFmdCwArZHsBEAAADAAQAAAMACDxImSABAAVoy4PLIAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAAABiAAAAAAAAABhzdHRzAAAAAAAAAAEAAAAGAABAAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAGAAAAAQAAACxzdHN6AAAAAAAAAAAAAAAGAAAAGwAAAAoAAAAKAAAACQAAAAkAAAAJAAAAFHN0Y28AAAAAAAAAAQAAA2sAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYzLjE2LjEwMAAAAAhmcmVlAAAAUm1kYXQAAAAXZYiEBf///wRRQABQ58cAAbBo4AAjQ4AAAAAGQZo4C/qAAAAABkGaVAL+oAAAAAVBmmAX9QAAAAVBmoAW9QAAAAVBmqAV9Q==',
  'base64',
)

function gifWithComment(size: number, marker: string) {
  const bytes = Buffer.alloc(size)
  gif.copy(bytes, 0, 0, gif.length - 1)
  let offset = gif.length - 1
  bytes.set([0x21, 0xfe], offset)
  offset += 2
  const markerBytes = Buffer.from(marker)
  bytes[offset] = markerBytes.length
  offset += 1
  markerBytes.copy(bytes, offset)
  offset += markerBytes.length
  while (offset < bytes.length - 2) {
    const length = Math.min(255, bytes.length - offset - 3)
    if (length === 0) {
      break
    }
    bytes[offset] = length
    offset += length + 1
  }
  bytes[offset + 1] = 0x3b
  return bytes
}

/**
 * A media entry for `save_item`: a small valid file padded to `size` bytes.
 * Each call gives different bytes, so no two entries are duplicates.
 */
export function file(
  contentType: 'image/png' | 'image/gif' | 'video/mp4',
  size = 2048,
) {
  const marker = randomUUID()
  if (contentType === 'image/gif') {
    return {
      base64: gifWithComment(size, marker).toString('base64'),
      contentType,
    }
  }
  const bytes = Buffer.alloc(size)
  const prefix = contentType === 'image/png' ? png : mp4
  prefix.copy(bytes)
  if (contentType === 'video/mp4') {
    bytes.writeUInt32BE(size - mp4.length, mp4.length)
    bytes.write('free', mp4.length + 4)
    bytes.write(marker, mp4.length + 8)
  } else {
    bytes.write(marker, png.length)
  }
  return { base64: bytes.toString('base64'), contentType }
}
