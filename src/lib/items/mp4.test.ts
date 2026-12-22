import { describe, expect, it } from 'vitest'
import { isMp4, mp4Size } from '@/lib/items/mp4'
import { mp4Clip } from '@/test/items'

const text = (value: string) => new TextEncoder().encode(value)

describe('isMp4', () => {
  it('needs a well-formed ftyp box first', () => {
    expect(isMp4(mp4Clip().bytes)).toBe(true)
    expect(isMp4(text(''))).toBe(false)
    expect(isMp4(text('ftyp'))).toBe(false)
    expect(isMp4(text('RIFFxxxxWEBP'))).toBe(false)
    // The box claims to be longer than the file.
    expect(isMp4(mp4Clip().bytes.subarray(0, 10))).toBe(false)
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
    // Its headers take the first 220 bytes.
    const { bytes } = mp4Clip()
    for (let length = 0; length < 220; length += 1) {
      expect(mp4Size(bytes.slice(0, length))).toBeNull()
    }
  })
})
