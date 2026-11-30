import { hexToOklch, luminanceOf } from './colour.ts'
import type { MotionPresetId } from './ids.ts'

// The bound of a living background against flashes (docs/plan/109-appearance.md, §B.5, И5; WCAG
// 2.3.1): how much the luminance of a point of the field may change in a third of a second. The
// estimate is ΔY₁/₃ = ΔY(colours) × intensity × r × speed / 3, where r is the rate of the field of
// a preset at speed 1 — the share of its colour range a point crosses in one second. The bound is
// 0.1, and half of it when a colour is a saturated red (OKLCH h 15…40°, C > 0.15).

/** The rate of the field of each preset at speed 1 (its shaders and the drift of `@repo/ui`). */
export const motionFieldRates: Readonly<Record<MotionPresetId, number>> = Object.freeze({
  // Spots of CSS that cross the screen in 30–60 s.
  drift: 0.25,
  // Four octaves of a slow noise with a warped domain.
  aurora: 0.6,
  // Three or four bands of sines.
  waves: 0.75,
  // Flakes of at most 5 px: each one is under the area of a flash; the field barely changes.
  snow: 0.3,
})

/** The most a point may change in luminance in a third of a second (2.3.1). */
export const FLASH_LIMIT = 0.1

const STEP = 0.05
const LOWEST = 0.2

/** A colour of the red that WCAG counts twice: OKLCH hue 15…40°, chroma above 0.15. */
export function isSaturatedRed(hex: string): boolean {
  const { C, h } = hexToOklch(hex)
  return C > 0.15 && h >= 15 && h <= 40
}

export interface MotionFlashInput {
  preset: MotionPresetId
  /** The colours of the field in one scheme. */
  colors: readonly string[]
  speed: number
  intensity: number
}

export interface MotionFlashBound {
  speed: number
  intensity: number
  /** The estimated change of luminance in a third of a second with these values. */
  flash: number
  /** The bound it is held under: 0.1, or 0.05 with a saturated red. */
  limit: number
  /** Whether the speed or the intensity was lowered. */
  lowered: boolean
}

/** The estimated change of luminance of a field in a third of a second (§B.5). */
export function motionFlash(input: MotionFlashInput): number {
  const levels = input.colors.map((hex) => luminanceOf(hex))
  const range = levels.length > 0 ? Math.max(...levels) - Math.min(...levels) : 0
  return (range * input.intensity * motionFieldRates[input.preset] * input.speed) / 3
}

const roundStep = (value: number) => Math.round(value * 100) / 100

/**
 * The speed and the intensity a field may have (§B.5): the speed is lowered first, then the
 * intensity, in steps of 0.05 down to 0.2, until the flash is under its bound.
 */
export function motionFlashBound(input: MotionFlashInput): MotionFlashBound {
  const limit = input.colors.some(isSaturatedRed) ? FLASH_LIMIT / 2 : FLASH_LIMIT
  let { speed, intensity } = input
  const under = () => motionFlash({ ...input, speed, intensity }) < limit
  while (!under() && speed > LOWEST + 1e-9) speed = roundStep(Math.max(LOWEST, speed - STEP))
  while (!under() && intensity > LOWEST + 1e-9)
    intensity = roundStep(Math.max(LOWEST, intensity - STEP))
  return {
    speed,
    intensity,
    flash: motionFlash({ ...input, speed, intensity }),
    limit,
    lowered: speed !== input.speed || intensity !== input.intensity,
  }
}
