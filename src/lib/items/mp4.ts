interface Size {
  height: number
  width: number
}

/** A box; its payload runs from `contentStart` to `end`. */
interface Box {
  contentStart: number
  end: number
  type: number
}

// Box types are four ASCII characters, compared as one 32-bit number.
const FTYP = 0x66_74_79_70
const MOOV = 0x6d_6f_6f_76
const TRAK = 0x74_72_61_6b
const TKHD = 0x74_6b_68_64

/**
 * The MP4 boxes between two offsets; stops at the first malformed one. A file
 * can hold millions of them, so loop over them and never collect them.
 */
function* boxes(view: DataView, from: number, to: number): Generator<Box> {
  let start = from
  while (start + 8 <= to) {
    let headerSize = 8
    let size = view.getUint32(start)
    if (size === 0) {
      // The box runs to the end.
      size = to - start
    } else if (size === 1) {
      // The real size is a 64-bit number after the type.
      headerSize = 16
      size = start + 16 <= to ? Number(view.getBigUint64(start + 8)) : 0
    }
    const end = start + size
    if (size < headerSize || !Number.isSafeInteger(size) || end > to) {
      return
    }
    yield {
      contentStart: start + headerSize,
      end,
      type: view.getUint32(start + 4),
    }
    start = end
  }
}

function viewOf(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

/**
 * Whether a file starts with the `ftyp` box every MP4 opens with: a brand and
 * its version, 8 bytes, then other brands. A size of 0 would make the whole
 * file that box, whatever it holds.
 */
export function isMp4(bytes: Uint8Array) {
  const view = viewOf(bytes)
  for (const { contentStart, end, type } of boxes(view, 0, view.byteLength)) {
    return type === FTYP && end - contentStart >= 8 && view.getUint32(0) !== 0
  }
  return false
}

/** The size a track header (`tkhd`) shows its track at; 0×0 for audio. */
function trackSize(view: DataView, { contentStart, end }: Box): Size | null {
  if (contentStart >= end) {
    return null
  }
  // Version 1 has 64-bit times, which take 12 more bytes.
  const matrix =
    contentStart + 40 + (view.getUint8(contentStart) === 1 ? 12 : 0)
  if (matrix + 44 > end) {
    return null
  }
  // Both are 16.16 fixed-point numbers.
  const width = Math.round(view.getUint32(matrix + 36) / 65_536)
  const height = Math.round(view.getUint32(matrix + 40) / 65_536)
  // A phone held upright records a turned track: no horizontal scale.
  const turned = view.getInt32(matrix) === 0 && view.getInt32(matrix + 4) !== 0
  return turned ? { height: width, width: height } : { height, width }
}

/** The boxes of one type directly inside another. */
function* childrenOf(view: DataView, parent: Box, type: number) {
  for (const box of boxes(view, parent.contentStart, parent.end)) {
    if (box.type === type) {
      yield box
    }
  }
}

/** The size an MP4 is shown at, or null when its headers do not say. */
export function mp4Size(bytes: Uint8Array): Size | null {
  const view = viewOf(bytes)
  const file: Box = { contentStart: 0, end: view.byteLength, type: 0 }
  for (const moov of childrenOf(view, file, MOOV)) {
    for (const trak of childrenOf(view, moov, TRAK)) {
      for (const header of childrenOf(view, trak, TKHD)) {
        const size = trackSize(view, header)
        if (size && size.width > 0 && size.height > 0) {
          return size
        }
      }
    }
  }
  return null
}
