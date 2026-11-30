// The grammar of every value that reaches backdrop CSS (plan 109, И1). Ui does not trust the
// caller: colours are `#rrggbb`, numbers are finite and formatted here, never by the caller.

export const HEX_PATTERN = /^#[0-9a-f]{6}$/

/** The only image address a backdrop accepts: two uuids under the private route (§E.8). */
export const IMAGE_SRC_PATTERN = /^\/api\/appearance\/images\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/

/** The static grain tile in apps/web/public (128 × 128, grey noise, same origin). */
export const GRAIN_TILE_URL = '/appearance/grain.png'
export const GRAIN_TILE_SIZE = 128

export function isHex(value: unknown): value is string {
  return typeof value === 'string' && HEX_PATTERN.test(value)
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

/** A plain decimal: never an exponent, at most three places, no `-0`. */
export function num(value: number): string {
  const fixed = clamp(value, -1e6, 1e6).toFixed(3)
  const trimmed = fixed.replace(/\.?0+$/, '')
  return trimmed === '-0' || trimmed === '' ? '0' : trimmed
}

export function px(value: number): string {
  return `${num(value)}px`
}

export function pct(value: number): string {
  return `${num(value)}%`
}

export function deg(value: number): string {
  return `${num(value)}deg`
}

/** sRGB channels 0–255 of a validated hex. */
export function hexChannels(hex: string): [number, number, number] {
  if (!isHex(hex)) throw new Error('Not a #rrggbb colour')
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)) as [
    number,
    number,
    number,
  ]
}

/** `rgba(r, g, b, a)` in the textual format of theme/tokens.ts. */
export function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexChannels(hex)
  return `rgba(${r}, ${g}, ${b}, ${num(clamp(alpha, 0, 1))})`
}

/** sRGB 0–1 floats for a shader uniform. */
export function hexToUnit(hex: string): [number, number, number] {
  const [r, g, b] = hexChannels(hex)
  return [r / 255, g / 255, b / 255]
}

/** One backdrop layer as React style keys; every value was built by this module. */
export type BackdropLayerStyle = {
  backgroundColor: string
  backgroundImage?: string
  backgroundSize?: string
  backgroundPosition?: string
  backgroundRepeat?: string
}
