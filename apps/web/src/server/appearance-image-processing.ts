import 'server-only'

import {
  appearanceLimits,
  averageColour,
  extractSwatches,
  luminanceRange,
} from '@repo/domain/appearance'
import sharp from 'sharp'
import { z } from 'zod'

// A picture for the background of the cabinet (docs/plan/109-appearance.md, §E.8, §C.8): the
// pipeline of the avatar (avatar-image.ts) with a larger frame and the colours of the picture.

/** A file as it comes in, before it is re-encoded. */
export const MAX_BACKGROUND_BYTES = appearanceLimits.imageBytesIn
export const MAX_BACKGROUND_PIXELS = 50_000_000
/** The longest side of a stored picture. */
export const BACKGROUND_SIDE = appearanceLimits.imageSide
export const BACKGROUND_CONTENT_TYPE = 'image/webp'
/** A stored picture: the CHECK of `appearance_images.bytes`. */
export const MAX_STORED_BACKGROUND_BYTES = appearanceLimits.imageBytesStored
/** Uploads that may wait for the decoder; each one holds its file of up to 10 MiB. */
export const MAX_WAITING_BACKGROUNDS = 2
/** The qualities tried in turn until the WebP fits its limit: q82 first (§E.8). */
const QUALITIES = [82, 72, 60] as const
/** The side of the raw thumbnail the colours are read from (§C.8). */
const SWATCH_SIDE = 48

export const ANIMATED_BACKGROUND_MESSAGE =
  'Анимированные картинки для фона не подходят — загрузите обычное фото'
export const BACKGROUND_TOO_LARGE_MESSAGE = 'Картинка должна быть не больше 10 МБ.'
export const BACKGROUND_TYPE_MESSAGE = 'Подходят картинки в форматах JPEG, PNG и WebP.'

// One libvips thread per image, process-wide (as avatar-image.ts sets it).
sharp.concurrency(1)

const imageTypes = ['image/jpeg', 'image/png', 'image/webp'] as const
const fileSchema = z.file()

/** A public message with its HTTP status; decoder details never leave the server. */
export class AppearanceImageError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'AppearanceImageError'
    this.status = status
  }
}

/** Both the claimed MIME and the bytes must be an allowed raster format. */
function sniffMime(bytes: Uint8Array): (typeof imageTypes)[number] | null {
  const startsWith = (prefix: number[], offset = 0) =>
    bytes.length >= offset + prefix.length && prefix.every((byte, i) => bytes[offset + i] === byte)

  if (startsWith([0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8))
    return 'image/webp'
  return null
}

/**
 * An animated PNG (APNG): libvips reads only its default frame, so `pages` stays 1. Its `acTL`
 * chunk comes before the first `IDAT`; the chunks are walked up to there.
 */
function isAnimatedPng(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let offset = 8; offset + 8 <= bytes.byteLength;) {
    const length = view.getUint32(offset)
    const type = String.fromCodePoint(...bytes.subarray(offset + 4, offset + 8))
    if (type === 'acTL') return true
    if (type === 'IDAT' || type === 'IEND') return false
    offset += 12 + length
  }
  return false
}

let decoding = false
const waiting: (() => void)[] = []

/**
 * One decode of a background at a time in this process: a frame of 50 Mpx takes about 200 MB.
 * A full queue refuses rather than piling files up in memory.
 */
async function decodeInTurn<T>(decode: () => Promise<T>): Promise<T> {
  if (decoding) {
    if (waiting.length >= MAX_WAITING_BACKGROUNDS)
      throw new AppearanceImageError(
        503,
        'Сейчас загружается много картинок. Попробуйте через минуту.',
      )
    await new Promise<void>((resolve) => waiting.push(resolve))
  }
  decoding = true
  try {
    return await decode()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else decoding = false
  }
}

export interface ProcessedBackground {
  bytes: Uint8Array
  width: number
  height: number
  /** The main colours, the largest first: lowercase `#rrggbb`, at most 6. */
  swatches: string[]
  /** Shown while the picture loads. */
  average: string
  /** The relative luminance of the darkest and the lightest 2 % (p2, p98). */
  luminanceLow: number
  luminanceHigh: number
}

/** The colours of a stored picture, read from a 48×48 raw copy (§C.8). */
async function coloursOf(webp: Uint8Array) {
  const { data, info } = await sharp(webp)
    .resize(SWATCH_SIDE, SWATCH_SIDE, { fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const options = { channels: 4 as const }
  const swatches = extractSwatches(data, info.width, info.height, options).slice(
    0,
    appearanceLimits.swatches,
  )
  const average = averageColour(data, info.width, info.height, options)
  const { low, high } = luminanceRange(data, info.width, info.height, options)
  return { swatches, average, luminanceLow: low, luminanceHigh: Math.max(low, high) }
}

/**
 * Decodes every pixel, applies EXIF rotation, strips metadata and produces a WebP of at most
 * 2560 px a side and 1.5 MB, with its colours.
 */
export async function processBackgroundImage(value: unknown): Promise<ProcessedBackground> {
  const parsed = fileSchema.safeParse(value)
  if (!parsed.success) throw new AppearanceImageError(400, 'Выберите файл картинки.')
  const file = parsed.data
  if (file.size === 0) throw new AppearanceImageError(400, 'Файл картинки пуст.')
  if (file.size > MAX_BACKGROUND_BYTES)
    throw new AppearanceImageError(413, BACKGROUND_TOO_LARGE_MESSAGE)
  if (!(imageTypes as readonly string[]).includes(file.type))
    throw new AppearanceImageError(415, BACKGROUND_TYPE_MESSAGE)

  const bytes = new Uint8Array(await file.arrayBuffer())
  if (sniffMime(bytes) !== file.type)
    throw new AppearanceImageError(415, 'Содержимое файла не соответствует формату картинки.')
  if (file.type === 'image/png' && isAnimatedPng(bytes))
    throw new AppearanceImageError(400, ANIMATED_BACKGROUND_MESSAGE)

  return decodeInTurn(async () => {
    try {
      const source = () =>
        sharp(bytes, {
          failOn: 'error',
          limitInputPixels: MAX_BACKGROUND_PIXELS,
          sequentialRead: true,
        }).timeout({ seconds: 20 })
      const metadata = await source().metadata()
      if (
        !metadata.width ||
        !metadata.height ||
        metadata.width * metadata.height > MAX_BACKGROUND_PIXELS ||
        !['jpeg', 'png', 'webp'].includes(metadata.format ?? '')
      )
        throw new AppearanceImageError(400, 'Картинка слишком большая или повреждена.')
      if ((metadata.pages ?? 1) > 1)
        throw new AppearanceImageError(400, ANIMATED_BACKGROUND_MESSAGE)

      // The best quality that fits: one encoding after the other, the first to fit ends it.
      let fitted: { bytes: Uint8Array; width: number; height: number } | null = null
      for (const quality of QUALITIES) {
        const { data, info } = await source() // NOSONAR: in order: a lower quality only when a higher one did not fit
          .rotate()
          .resize(BACKGROUND_SIDE, BACKGROUND_SIDE, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality, effort: 4 })
          .toBuffer({ resolveWithObject: true })
        if (data.byteLength > MAX_STORED_BACKGROUND_BYTES) continue
        fitted = { bytes: new Uint8Array(data), width: info.width, height: info.height }
        break
      }
      if (!fitted)
        throw new AppearanceImageError(
          400,
          'Не удалось подготовить картинку. Выберите другой файл.',
        )
      return { ...fitted, ...(await coloursOf(fitted.bytes)) }
    } catch (error) {
      if (error instanceof AppearanceImageError) throw error
      throw new AppearanceImageError(400, 'Не удалось прочитать картинку. Проверьте файл.')
    }
  })
}
