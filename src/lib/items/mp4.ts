interface Size {
  height: number
  width: number
}

interface Box {
  end: number
  start: number
  type: string
}

function typeAt(view: DataView, offset: number) {
  return String.fromCharCode(
    ...[4, 5, 6, 7].map(index => view.getUint8(offset + index)),
  )
}

/** The MP4 boxes between two offsets; stops at the first malformed one. */
function* boxes(view: DataView, from: number, to: number): Generator<Box> {
  let start = from
  while (start + 8 <= to) {
    let size = view.getUint32(start)
    if (size === 0) {
      size = to - start
    } else if (size === 1 && start + 16 <= to) {
      size = Number(view.getBigUint64(start + 8))
    }
    const end = start + size
    if (size < 8 || end > to) {
      return
    }
    yield { end, start, type: typeAt(view, start) }
    start = end
  }
}

function viewOf(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

/** Whether a file starts with the `ftyp` box every MP4 opens with. */
export function isMp4(bytes: Uint8Array) {
  const [first] = boxes(viewOf(bytes), 0, bytes.byteLength)
  return first?.type === 'ftyp'
}

/** The size a track header (`tkhd`) shows its track at; 0×0 for audio. */
function trackSize(view: DataView, { end, start }: Box): Size | null {
  if (end - start < 12) {
    return null
  }
  // Version 1 has 64-bit times, which take 12 more bytes.
  const matrix = start + 48 + (view.getUint8(start + 8) === 1 ? 12 : 0)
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
function childrenOf(view: DataView, { end, start }: Box, type: string) {
  return [...boxes(view, start + 8, end)].filter(box => box.type === type)
}

/** The size an MP4 is shown at, or null when its headers do not say. */
export function mp4Size(bytes: Uint8Array): Size | null {
  const view = viewOf(bytes)
  const file: Box = { end: bytes.byteLength, start: -8, type: '' }
  const sizes = childrenOf(view, file, 'moov')
    .flatMap(moov => childrenOf(view, moov, 'trak'))
    .flatMap(trak => childrenOf(view, trak, 'tkhd'))
    .map(header => trackSize(view, header))
  return sizes.find(size => size && size.width > 0 && size.height > 0) ?? null
}
