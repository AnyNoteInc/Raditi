// The colour maths of the look of the cabinet (docs/plan/109-appearance.md, §A.9): hex, sRGB, linear
// sRGB, OKLab and OKLCH (the matrices of Björn Ottosson), the gamut, the relative luminance and the
// contrast of WCAG 2.2, and the two blends a browser does — `color-mix(in srgb)` and a colour with
// an alpha over another. Pure and deterministic: no Date, no Math.random.

/** An sRGB colour, each channel encoded (gamma) in 0…1. */
export interface Rgb {
  r: number
  g: number
  b: number
}
/** OKLab: L 0…1, a and b around 0. */
export interface Oklab {
  L: number
  a: number
  b: number
}
/** OKLCH: L 0…1, C ≥ 0, h in degrees 0…360. */
export interface Oklch {
  L: number
  C: number
  h: number
}

const HEX_ANY = /^#?([0-9a-fA-F]{6})$/

/** `#rrggbb` (any case, with or without `#`) as encoded sRGB; null when it is not one. */
export function parseHex(hex: string): Rgb | null {
  const match = HEX_ANY.exec(hex)
  if (!match?.[1]) return null
  const value = Number.parseInt(match[1], 16)
  return { r: ((value >> 16) & 255) / 255, g: ((value >> 8) & 255) / 255, b: (value & 255) / 255 }
}

/** Like parseHex for a value the code itself made: a broken one is black, never a throw. */
export function rgbOf(hex: string): Rgb {
  return parseHex(hex) ?? { r: 0, g: 0, b: 0 }
}

const byte = (channel: number) => Math.min(255, Math.max(0, Math.round(channel * 255)))

/** The 8-bit channels of a colour, clamped and rounded as a browser stores them. */
export function bytesOf(rgb: Rgb): [number, number, number] {
  return [byte(rgb.r), byte(rgb.g), byte(rgb.b)]
}

/** Lowercase `#rrggbb`, clamped and rounded. */
export function toHex(rgb: Rgb): string {
  return `#${bytesOf(rgb)
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')}`
}

/** `#RRGGBB` or `RRGGBB` in any case as the canonical lowercase `#rrggbb`; null when not one. */
export function canonicalHex(hex: string): string | null {
  const rgb = parseHex(hex)
  return rgb ? toHex(rgb) : null
}

export function srgbToLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

export function linearToSrgb(channel: number): number {
  return channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055
}

/** Encoded sRGB → OKLab. */
export function rgbToOklab(rgb: Rgb): Oklab {
  const r = srgbToLinear(rgb.r)
  const g = srgbToLinear(rgb.g)
  const b = srgbToLinear(rgb.b)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  }
}

/** OKLab → linear sRGB, unclamped: a channel outside 0…1 means out of the gamut. */
export function oklabToLinear(lab: Oklab): Rgb {
  const l = (lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b) ** 3
  const m = (lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b) ** 3
  const s = (lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b) ** 3
  return {
    r: 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  }
}

export function oklabToOklch(lab: Oklab): Oklch {
  const C = Math.hypot(lab.a, lab.b)
  const h = C < 1e-9 ? 0 : ((((Math.atan2(lab.b, lab.a) * 180) / Math.PI) % 360) + 360) % 360
  return { L: lab.L, C, h }
}

export function oklchToOklab(lch: Oklch): Oklab {
  const angle = (lch.h * Math.PI) / 180
  return { L: lch.L, a: lch.C * Math.cos(angle), b: lch.C * Math.sin(angle) }
}

export function rgbToOklch(rgb: Rgb): Oklch {
  return oklabToOklch(rgbToOklab(rgb))
}

export function hexToOklch(hex: string): Oklch {
  return rgbToOklch(rgbOf(hex))
}

const GAMUT_EPSILON = 1e-6
const inGamut = (linear: Rgb) =>
  [linear.r, linear.g, linear.b].every(
    (channel) => channel >= -GAMUT_EPSILON && channel <= 1 + GAMUT_EPSILON,
  )

const encode = (linear: Rgb): Rgb => ({
  r: linearToSrgb(Math.min(1, Math.max(0, linear.r))),
  g: linearToSrgb(Math.min(1, Math.max(0, linear.g))),
  b: linearToSrgb(Math.min(1, Math.max(0, linear.b))),
})

/**
 * OKLCH → encoded sRGB inside the gamut: L and the hue stay, the chroma is lowered by a binary
 * search until every channel fits (§A.9, «отображение в гамут»).
 */
export function oklchToRgb(lch: Oklch): Rgb {
  const L = Math.min(1, Math.max(0, lch.L))
  const C = Math.max(0, lch.C)
  const first = oklabToLinear(oklchToOklab({ L, C, h: lch.h }))
  if (inGamut(first)) return encode(first)
  let low = 0
  let high = C
  for (let step = 0; step < 20; step += 1) {
    const middle = (low + high) / 2
    if (inGamut(oklabToLinear(oklchToOklab({ L, C: middle, h: lch.h })))) low = middle
    else high = middle
  }
  return encode(oklabToLinear(oklchToOklab({ L, C: low, h: lch.h })))
}

export function oklchToHex(lch: Oklch): string {
  return toHex(oklchToRgb(lch))
}

/** The relative luminance of WCAG 2.2 of an encoded sRGB colour. */
export function relativeLuminance(rgb: Rgb): number {
  return 0.2126 * srgbToLinear(rgb.r) + 0.7152 * srgbToLinear(rgb.g) + 0.0722 * srgbToLinear(rgb.b)
}

/** The luminance of a colour as the screen shows it: after rounding to 8 bits per channel. */
export function luminanceOf(colour: string | Rgb): number {
  const rgb = typeof colour === 'string' ? rgbOf(colour) : colour
  const [r, g, b] = bytesOf(rgb)
  return relativeLuminance({ r: r / 255, g: g / 255, b: b / 255 })
}

/** WCAG 2.2: (L1 + 0.05) / (L2 + 0.05), the lighter over the darker; 1…21. */
export function contrastOfLuminances(first: number, second: number): number {
  const light = Math.max(first, second)
  const dark = Math.min(first, second)
  return (light + 0.05) / (dark + 0.05)
}

export function contrastRatio(first: string | Rgb, second: string | Rgb): number {
  return contrastOfLuminances(luminanceOf(first), luminanceOf(second))
}

/**
 * `color-mix(in srgb, first share, second)` with the share of the first colour in 0…1, rounded to
 * 8 bits per channel as `Math.round(a × share + b × (1 − share))`: the same numbers the theme's
 * tests compute for today's `color-mix()` roles of `tokens.ts`.
 */
export function mixSrgb(first: string, share: number, second: string): string {
  const a = bytesOf(rgbOf(first))
  const b = bytesOf(rgbOf(second))
  const channel = (index: 0 | 1 | 2) => Math.round(a[index] * share + b[index] * (1 - share))
  return `#${[channel(0), channel(1), channel(2)]
    .map((value) => Math.min(255, Math.max(0, value)).toString(16).padStart(2, '0'))
    .join('')}`
}

/** A colour with an alpha over another, blended in encoded sRGB as a browser paints it. */
export function overSrgb(foreground: string, alpha: number, background: string): Rgb {
  const fg = rgbOf(foreground)
  const bg = rgbOf(background)
  const a = Math.min(1, Math.max(0, alpha))
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  }
}

/**
 * A colour with an alpha in the text form of `tokens.ts` `alpha()`: `rgba(36, 23, 16, 0.38)` —
 * the channels as integers, the opacity as JavaScript writes the number.
 */
export function rgbaOf(hex: string, alpha: number): string {
  const opacity = Math.round(Math.min(1, Math.max(0, alpha)) * 10_000) / 10_000
  return `rgba(${bytesOf(rgbOf(hex)).join(', ')}, ${opacity})`
}

/** The difference of two hues in degrees, 0…180. */
export function hueDistance(first: number, second: number): number {
  const difference = Math.abs((((first - second) % 360) + 360) % 360)
  return difference > 180 ? 360 - difference : difference
}
