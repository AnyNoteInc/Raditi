import type { BackdropTokens } from './backdrop-tokens.ts'
import { parseBackdropTokens } from './backdrop-schema.ts'
import { clamp, pct, rgba, type BackdropLayerStyle } from './css-values.ts'

export type MotionBackdropTokens = Extract<BackdropTokens, { kind: 'motion' }>

/**
 * The blobs of the «Пятна» preset. The poster paints them in place, the CSS renderer moves each one
 * by `transform` only, so the first animated frame equals the poster and nothing flashes.
 * `x`, `y`, `w`, `h` and the travel `dx`, `dy` are percent of the layer; `period` is seconds at speed 1.
 */
export const DRIFT_BLOBS = [
  { x: 22, y: 28, w: 70, h: 64, colour: 1, dx: 9, dy: 7, period: 30 },
  { x: 78, y: 24, w: 62, h: 58, colour: 2, dx: -8, dy: 9, period: 42 },
  { x: 70, y: 80, w: 74, h: 66, colour: 1, dx: -10, dy: -7, period: 51 },
  { x: 24, y: 78, w: 58, h: 60, colour: 2, dx: 7, dy: -9, period: 60 },
] as const

/** The three colours of a motion preset: the third repeats the second when only two are given. */
export function motionColours(colours: readonly string[]): [string, string, string] {
  const first = colours[0] ?? '#000000'
  const second = colours[1] ?? first
  return [first, second, colours[2] ?? second]
}

/** Blob alpha at the given intensity; shared by the poster and the CSS renderer. */
export function driftAlpha(intensity: number): number {
  return 0.35 + 0.5 * clamp(intensity, 0.2, 1)
}

function driftPoster(colours: [string, string, string], intensity: number, scale: number) {
  const alpha = driftAlpha(intensity)
  const size = clamp(scale, 0.5, 2)
  return DRIFT_BLOBS.map((blob) => {
    const colour = colours[blob.colour]
    return `radial-gradient(${pct((blob.w * size) / 2)} ${pct((blob.h * size) / 2)} at ${pct(blob.x)} ${pct(blob.y)}, ${rgba(colour, alpha)} 0%, ${rgba(colour, 0)} 100%)`
  }).join(', ')
}

/**
 * The still frame of a motion backdrop: what the server paints, what stays under reduced motion or
 * below `md`, and the static fallback. Built from the same colours as the renderer. `null` when the
 * tokens break ui's grammar.
 */
export function posterCss(
  tokens: BackdropTokens,
  scheme: 'light' | 'dark',
): BackdropLayerStyle | null {
  const valid = parseBackdropTokens(tokens)
  if (!valid || valid.kind !== 'motion') return null
  const colours = motionColours(valid.colors[scheme])
  const [base, second, third] = colours
  const k = clamp(valid.intensity, 0.2, 1)
  switch (valid.preset) {
    case 'drift':
      return { backgroundColor: base, backgroundImage: driftPoster(colours, k, valid.scale) }
    case 'aurora': {
      const a = 0.45 + 0.4 * k
      return {
        backgroundColor: base,
        backgroundImage: [
          `radial-gradient(60% 45% at 30% 35%, ${rgba(second, a)} 0%, ${rgba(second, 0)} 100%)`,
          `radial-gradient(55% 50% at 72% 62%, ${rgba(third, a * 0.8)} 0%, ${rgba(third, 0)} 100%)`,
        ].join(', '),
      }
    }
    case 'waves':
      return {
        backgroundColor: base,
        backgroundImage: `linear-gradient(180deg, ${rgba(second, 0)} 35%, ${rgba(second, 0.3 * k)} 65%, ${rgba(third, 0.45 * k)} 100%)`,
      }
    case 'snow':
      return {
        backgroundColor: base,
        backgroundImage: `linear-gradient(180deg, ${rgba(second, 0)} 0%, ${rgba(second, 0.25 * k)} 100%)`,
      }
  }
}
