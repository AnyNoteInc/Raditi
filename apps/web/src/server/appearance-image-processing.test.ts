import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import {
  ANIMATED_BACKGROUND_MESSAGE,
  BACKGROUND_SIDE,
  MAX_BACKGROUND_BYTES,
  MAX_BACKGROUND_PIXELS,
  MAX_STORED_BACKGROUND_BYTES,
  MAX_WAITING_BACKGROUNDS,
  processBackgroundImage,
} from './appearance-image-processing'

const raster = (width = 12, height = 8, background = '#ff6820') =>
  sharp({ create: { width, height, channels: 4, background } })

const file = (bytes: Uint8Array, type: string, name = 'photo') =>
  new File([bytes as Uint8Array<ArrayBuffer>], name, { type })

describe('processBackgroundImage', () => {
  it.each(['jpeg', 'png', 'webp'] as const)(
    'decodes a real %s into WebP without metadata, with its colours',
    async (format) => {
      const source = await raster().toFormat(format).toBuffer()
      const result = await processBackgroundImage(file(source, `image/${format}`))
      const metadata = await sharp(result.bytes).metadata()
      expect(metadata.format).toBe('webp')
      expect(metadata.exif).toBeUndefined()
      expect(metadata.icc).toBeUndefined()
      expect([result.width, result.height]).toEqual([12, 8])
      expect(result.swatches.length).toBeGreaterThan(0)
      expect(result.swatches.length).toBeLessThanOrEqual(6)
      for (const hex of [...result.swatches, result.average]) expect(hex).toMatch(/^#[0-9a-f]{6}$/)
      expect(result.luminanceLow).toBeGreaterThanOrEqual(0)
      expect(result.luminanceHigh).toBeGreaterThanOrEqual(result.luminanceLow)
      expect(result.luminanceHigh).toBeLessThanOrEqual(1)
    },
  )

  it('fits a large photo inside 2560 px, applies EXIF rotation and drops private metadata', async () => {
    const source = await raster(3000, 1500)
      .jpeg()
      .withExif({ IFD0: { Artist: 'Private author' } })
      .toBuffer()
    const wide = await processBackgroundImage(file(source, 'image/jpeg'))
    expect([wide.width, wide.height]).toEqual([BACKGROUND_SIDE, BACKGROUND_SIDE / 2])
    expect((await sharp(wide.bytes).metadata()).exif).toBeUndefined()

    // Orientation 6: the camera held upright; the stored picture is turned to match.
    const rotated = await raster(40, 20).jpeg().withMetadata({ orientation: 6 }).toBuffer()
    const upright = await processBackgroundImage(file(rotated, 'image/jpeg'))
    expect([upright.width, upright.height]).toEqual([20, 40])
  })

  it('keeps a stored picture within its 1.5 MB limit even for noise', async () => {
    const side = 1600
    const noise = new Uint8Array(side * side * 3)
    let seed = 7
    for (let at = 0; at < noise.length; at += 1) {
      seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff
      noise[at] = seed & 0xff
    }
    const source = await sharp(noise, { raw: { width: side, height: side, channels: 3 } })
      .png({ compressionLevel: 1 })
      .toBuffer()
    expect(source.byteLength).toBeLessThan(MAX_BACKGROUND_BYTES)
    const result = await processBackgroundImage(file(source, 'image/png'))
    expect(result.bytes.byteLength).toBeLessThanOrEqual(MAX_STORED_BACKGROUND_BYTES)
  }, 60_000)

  it('finds the colours of the picture deterministically', async () => {
    const half = new Uint8Array(48 * 48 * 3)
    for (let at = 0; at < half.length; at += 3) {
      const left = (at / 3) % 48 < 24
      half.set(left ? [0x1e, 0x3a, 0x8a] : [0xf5, 0xe6, 0xc8], at)
    }
    const source = await sharp(half, { raw: { width: 48, height: 48, channels: 3 } })
      .png()
      .toBuffer()
    const first = await processBackgroundImage(file(source, 'image/png'))
    const second = await processBackgroundImage(file(source, 'image/png'))
    expect(second.swatches).toEqual(first.swatches)
    expect(first.swatches.length).toBeGreaterThanOrEqual(2)
    expect(first.luminanceLow).toBeLessThan(0.1)
    expect(first.luminanceHigh).toBeGreaterThan(0.7)
  })

  it('refuses SVG, HEIC, HTML and a MIME that does not match the bytes with 415', async () => {
    for (const [body, type] of [
      ['<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/png'],
      ['<html><script>bad()</script></html>', 'image/jpeg'],
      ['<svg/>', 'image/svg+xml'],
      ['\0\0\0\x18ftypheic', 'image/heic'],
      ['GIF89a', 'image/gif'],
    ] as const)
      await expect(
        processBackgroundImage(new File([body], 'photo', { type })),
      ).rejects.toMatchObject({ status: 415 })
    const png = await raster().png().toBuffer()
    await expect(processBackgroundImage(file(png, 'image/jpeg'))).rejects.toMatchObject({
      status: 415,
    })
  })

  it('refuses empty, oversized, truncated and non-file input', async () => {
    await expect(processBackgroundImage(file(new Uint8Array(), 'image/png'))).rejects.toMatchObject(
      { status: 400 },
    )
    await expect(
      processBackgroundImage(file(new Uint8Array(MAX_BACKGROUND_BYTES + 1), 'image/png')),
    ).rejects.toMatchObject({ status: 413, message: 'Картинка должна быть не больше 10 МБ.' })
    const png = await raster(64, 64).png().toBuffer()
    await expect(
      processBackgroundImage(file(png.subarray(0, 40), 'image/png')),
    ).rejects.toMatchObject({ status: 400 })
    await expect(processBackgroundImage('photo.png')).rejects.toMatchObject({ status: 400 })
  })

  it('refuses small compressed files that expand beyond 50 Mpx', async () => {
    const side = Math.ceil(Math.sqrt(MAX_BACKGROUND_PIXELS)) + 1
    const source = await sharp({
      create: { width: side, height: side, channels: 3, background: '#000000' },
    })
      .png({ compressionLevel: 9 })
      .toBuffer()
    expect(source.byteLength).toBeLessThan(MAX_BACKGROUND_BYTES)
    await expect(processBackgroundImage(file(source, 'image/png'))).rejects.toMatchObject({
      status: 400,
    })
  }, 60_000)

  it('refuses an animated picture with the text of the plan', async () => {
    const pixels = new Uint8Array(8 * 16 * 3).fill(255)
    pixels.fill(0, pixels.byteLength / 2)
    const source = await sharp(pixels, {
      raw: { width: 8, height: 16, pageHeight: 8, channels: 3 },
    })
      .webp({ delay: [100, 100] })
      .toBuffer()
    await expect(processBackgroundImage(file(source, 'image/webp'))).rejects.toMatchObject({
      status: 400,
      message: ANIMATED_BACKGROUND_MESSAGE,
    })
  })

  it('refuses an animated PNG, whose default frame libvips would read as a still', async () => {
    const png = await raster().png().toBuffer()
    // acTL (2 frames, endless) right after IHDR, before IDAT; the CRC is not checked here.
    const acTL = Buffer.alloc(20)
    acTL.writeUInt32BE(8, 0)
    acTL.write('acTL', 4, 'latin1')
    acTL.writeUInt32BE(2, 8)
    acTL.writeUInt32BE(0, 12)
    const ihdrEnd = 8 + 12 + png.readUInt32BE(8)
    const source = Buffer.concat([png.subarray(0, ihdrEnd), acTL, png.subarray(ihdrEnd)])
    await expect(processBackgroundImage(file(source, 'image/png'))).rejects.toMatchObject({
      status: 400,
      message: ANIMATED_BACKGROUND_MESSAGE,
    })
  })

  it('decodes one picture at a time and refuses uploads beyond a short queue', async () => {
    const source = await raster(1200, 1200).png().toBuffer()
    const results = await Promise.allSettled(
      Array.from({ length: MAX_WAITING_BACKGROUNDS + 3 }, () =>
        processBackgroundImage(file(source, 'image/png')),
      ),
    )
    for (const result of results.slice(0, MAX_WAITING_BACKGROUNDS + 1))
      expect(result.status).toBe('fulfilled')
    for (const result of results.slice(MAX_WAITING_BACKGROUNDS + 1))
      expect(result).toMatchObject({ status: 'rejected', reason: { status: 503 } })
    await expect(processBackgroundImage(file(source, 'image/png'))).resolves.toMatchObject({
      width: 1200,
    })
  }, 60_000)
})
