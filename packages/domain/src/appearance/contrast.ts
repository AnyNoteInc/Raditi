import {
  contrastOfLuminances,
  hexToOklch,
  luminanceOf,
  oklchToHex,
  type Oklch,
  type Rgb,
} from './colour.ts'

// Contrast by construction (docs/plan/109-appearance.md, §A.9): a colour that does not stand out
// enough from its backgrounds is moved in OKLCH lightness — its hue stays, its chroma drops only
// where the gamut ends — and an on-colour is chosen from a short list.

/** The thresholds of WCAG 2.2: text 4.5 (1.4.3), AAA 7 (1.4.6), non-text 3 (1.4.11), a hover 1.2. */
export const WCAG = Object.freeze({ text: 4.5, aaa: 7, nonText: 3, hover: 1.2 })

/** What a search aims above its threshold, so that the colour rounded to hex still passes it. */
export const CONTRAST_MARGIN = 0.05

const SEARCH_STEPS = 24

/** Away from light backgrounds (the light scheme) or from dark ones (the dark scheme). */
export type ContrastDirection = 'darker' | 'lighter'

/** The lowest contrast of a colour to each of its backgrounds. */
export function minContrast(colour: string | Rgb, backgrounds: readonly (string | Rgb)[]): number {
  const own = luminanceOf(colour)
  let lowest = Number.POSITIVE_INFINITY
  for (const background of backgrounds)
    lowest = Math.min(lowest, contrastOfLuminances(own, luminanceOf(background)))
  return lowest
}

/** The colour at a lightness, its hue kept and its chroma lowered at the edge of the gamut. */
const atLightness = (colour: Oklch, L: number) => oklchToHex({ L, C: colour.C, h: colour.h })

/**
 * The colour nearest to `L0` on the way to `edge` for which `passes` holds: a binary search of 24
 * steps. null — not even the edge passes.
 */
function searchLightness(
  colour: Oklch,
  edge: 0 | 1,
  passes: (hex: string) => boolean,
): string | null {
  const far = atLightness(colour, edge)
  if (!passes(far)) return null
  let near = colour.L
  let found = far
  let bound: number = edge
  for (let step = 0; step < SEARCH_STEPS; step += 1) {
    const middle = (near + bound) / 2
    const hex = atLightness(colour, middle)
    if (passes(hex)) {
      bound = middle
      found = hex
    } else near = middle
  }
  return found
}

export interface ContrastResult {
  hex: string
  /** Whether the threshold is met; false — the best the lightness could do. */
  ok: boolean
  /** Whether the colour was moved. */
  moved: boolean
}

/**
 * `fg` with at least `target` contrast to every background: unchanged when it has it, otherwise
 * moved in lightness the least towards `direction` (§A.9). When not even the edge of that way
 * reaches the target, the edge — black or white — and `ok: false`.
 */
export function ensureContrast(
  fg: string,
  backgrounds: readonly (string | Rgb)[],
  target: number,
  direction: ContrastDirection,
): ContrastResult {
  if (minContrast(fg, backgrounds) >= target) return { hex: fg, ok: true, moved: false }
  const colour = hexToOklch(fg)
  const edge = direction === 'darker' ? 0 : 1
  const aim = target + CONTRAST_MARGIN
  const found = searchLightness(colour, edge, (hex) => minContrast(hex, backgrounds) >= aim)
  if (found !== null && minContrast(found, backgrounds) >= target)
    return { hex: found, ok: true, moved: true }
  const far = atLightness(colour, edge)
  return { hex: far, ok: minContrast(far, backgrounds) >= target, moved: true }
}

/**
 * A colour whose relative luminance stays within a bound (the polarity of §A.9): moved in
 * lightness the least until `Y ≥ min` or `Y ≤ max`.
 */
export function ensureLuminance(
  colour: string,
  bound: { min: number } | { max: number },
): ContrastResult {
  const fits = (hex: string) => {
    const y = luminanceOf(hex)
    return 'min' in bound ? y >= bound.min : y <= bound.max
  }
  if (fits(colour)) return { hex: colour, ok: true, moved: false }
  const lch = hexToOklch(colour)
  const edge = 'min' in bound ? 1 : 0
  // A small margin keeps the bound after rounding to hex.
  const aim = (hex: string) => {
    const y = luminanceOf(hex)
    return 'min' in bound ? y >= bound.min + 0.002 : y <= bound.max - 0.0005
  }
  const found = searchLightness(lch, edge, aim)
  if (found !== null && fits(found)) return { hex: found, ok: true, moved: true }
  const far = atLightness(lch, edge)
  return { hex: far, ok: fits(far), moved: true }
}

export interface PickResult {
  hex: string
  ok: boolean
  /** The lowest contrast of the chosen colour to the fills. */
  contrast: number
}

/**
 * The colour to put on one or more fills (§A.5, «выбор»): the first candidate that has `target`
 * to every fill, so the order is the preference; when none has, the one with the most contrast.
 */
export function pickOn(
  fills: readonly (string | Rgb)[],
  candidates: readonly string[],
  target: number,
): PickResult {
  let best: PickResult | null = null
  for (const candidate of candidates) {
    const contrast = minContrast(candidate, fills)
    if (contrast >= target) return { hex: candidate, ok: true, contrast }
    if (best === null || contrast > best.contrast) best = { hex: candidate, ok: false, contrast }
  }
  return best ?? { hex: '#000000', ok: false, contrast: minContrast('#000000', fills) }
}

/** Whether a colour is lighter (as the eye reads it) than another: the way away from it. */
export function awayFrom(colour: string): ContrastDirection {
  return luminanceOf(colour) > 0.18 ? 'darker' : 'lighter'
}
