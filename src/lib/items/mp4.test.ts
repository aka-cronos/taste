import { execFile } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { isMp4, mp4Size } from '@/lib/items/mp4'
import { mp4Clip } from '@/test/items'

const text = (value: string) => new TextEncoder().encode(value)

/** A box with its size in 32 bits; `size` overrides the real one. */
function box(type: string, body = new Uint8Array(), size?: number) {
  const bytes = new Uint8Array(8 + body.byteLength)
  new DataView(bytes.buffer).setUint32(0, size ?? bytes.byteLength)
  bytes.set(text(type), 4)
  bytes.set(body, 8)
  return bytes
}

/** The same box with its size in 64 bits, after the type. */
function box64(type: string, body = new Uint8Array(), size?: bigint) {
  const header = new Uint8Array(8)
  new DataView(header.buffer).setBigUint64(
    0,
    size ?? BigInt(16 + body.byteLength),
  )
  return box(type, join(header, body), 1)
}

function join(...parts: Uint8Array[]) {
  return new Uint8Array(Buffer.concat(parts))
}

const FTYP = box('ftyp', text('isom\0\0\0\0'))

/** The payload of a 1280×720 track header. */
function trackHeader(version: 0 | 1 = 0) {
  const matrix = version === 1 ? 52 : 40
  const bytes = new Uint8Array(matrix + 44)
  const view = new DataView(bytes.buffer)
  view.setUint8(0, version)
  view.setInt32(matrix, 65_536)
  view.setUint32(matrix + 36, 1280 * 65_536)
  view.setUint32(matrix + 40, 720 * 65_536)
  return bytes
}

describe('isMp4', () => {
  it('needs a well-formed ftyp box first', () => {
    expect(isMp4(mp4Clip().bytes)).toBe(true)
    expect(isMp4(text(''))).toBe(false)
    expect(isMp4(text('ftyp'))).toBe(false)
    expect(isMp4(text('RIFFxxxxWEBP'))).toBe(false)
    // The box claims to be longer than the file.
    expect(isMp4(mp4Clip().bytes.subarray(0, 10))).toBe(false)
  })

  it('takes a 64-bit size only when it covers its own header', () => {
    const brand = text('isom\0\0\0\0')
    expect(isMp4(box64('ftyp', brand))).toBe(true)
    expect(isMp4(box64('ftyp', brand, 8n))).toBe(false)
    expect(isMp4(box64('ftyp', brand, 15n))).toBe(false)
    expect(isMp4(box64('ftyp', brand, 2n ** 63n))).toBe(false)
    // Cut before the 64-bit size.
    expect(isMp4(box('ftyp', text('isom'), 1))).toBe(false)
  })

  it('needs a brand and its version', () => {
    expect(isMp4(FTYP)).toBe(true)
    expect(isMp4(box('ftyp'))).toBe(false)
    expect(isMp4(box('ftyp', text('isom')))).toBe(false)
    expect(isMp4(box64('ftyp'))).toBe(false)
  })

  it('rejects an ftyp box of size 0, which could hold anything', () => {
    const html = text('<html><script>alert(1)</script></html>')
    expect(isMp4(box('ftyp', html, 0))).toBe(false)
  })
})

describe('mp4Size', () => {
  it('reads the video track, past tracks without a size', () => {
    expect(mp4Size(mp4Clip({ height: 1080, width: 1920 }).bytes)).toEqual({
      height: 1080,
      width: 1920,
    })
  })

  it('follows the rotation of a clip recorded upright', () => {
    const { bytes } = mp4Clip({ height: 1080, turned: true, width: 1920 })
    expect(mp4Size(bytes)).toEqual({ height: 1920, width: 1080 })
  })

  it('reads bytes that start inside a larger buffer', () => {
    const { bytes } = mp4Clip()
    const shifted = new Uint8Array(bytes.byteLength + 5)
    shifted.set(bytes, 5)
    expect(mp4Size(shifted.subarray(5))).toEqual({ height: 720, width: 1280 })
  })

  it('answers null for headers cut short, never throws', () => {
    // Its headers take the first 224 bytes.
    const { bytes } = mp4Clip()
    for (let length = 0; length < 224; length += 1) {
      expect(mp4Size(bytes.slice(0, length))).toBeNull()
    }
  })

  it.each([
    ['moov', box64('moov', box('trak', box('tkhd', trackHeader())))],
    ['trak', box('moov', box64('trak', box('tkhd', trackHeader())))],
    ['tkhd', box('moov', box('trak', box64('tkhd', trackHeader())))],
    ['tkhd v1', box('moov', box('trak', box64('tkhd', trackHeader(1))))],
  ])('reads headers with a 64-bit %s box', (_name, moov) => {
    expect(mp4Size(join(FTYP, moov))).toEqual({ height: 720, width: 1280 })
  })

  it('reads a version 1 track header', () => {
    const moov = box('moov', box('trak', box('tkhd', trackHeader(1))))
    expect(mp4Size(join(FTYP, moov))).toEqual({ height: 720, width: 1280 })
  })

  it('walks a clip of the largest size full of tracks in little memory', async () => {
    // A fresh Node with a heap smaller than a Worker's: collecting the boxes
    // needs about 280 MB and kills it.
    const script = `
      const { isMp4, mp4Size } = await import(process.argv[1])
      const bytes = Buffer.alloc(15 * 1024 * 1024)
      bytes.writeUInt32BE(16, 0)
      bytes.write('ftypisom', 4)
      bytes.writeUInt32BE(bytes.length - 16, 16)
      bytes.write('moov', 20)
      for (let start = 24; start < bytes.length; start += 8) {
        bytes.writeUInt32BE(8, start)
        bytes.write('trak', start + 4)
      }
      console.log(JSON.stringify([isMp4(bytes), mp4Size(bytes)]))
    `
    const { stdout } = await promisify(execFile)(process.execPath, [
      '--max-old-space-size=64',
      '--input-type=module',
      '--eval',
      script,
      pathToFileURL('src/lib/items/mp4.ts').href,
    ])
    expect(JSON.parse(stdout)).toEqual([true, null])
  }, 30_000)
})
