import { z } from 'zod'

import type { BackdropTokens } from './backdrop-tokens.ts'
import { HEX_PATTERN, IMAGE_SRC_PATTERN } from './css-values.ts'

// Ui's own grammar for a backdrop (plan 109, §0.2): the domain schema checked it already, ui checks
// it again because ui imports no other package (`ui-is-pure`). Strict objects: an extra key fails.

const EPSILON = 1e-9

/** A finite number inside [min, max], tolerant of float noise at the edges. */
function range(min: number, max: number) {
  return z
    .number()
    .min(min - EPSILON)
    .max(max + EPSILON)
}

const hex = z.string().regex(HEX_PATTERN)
const pair = <T extends z.ZodType>(value: T) => z.strictObject({ light: value, dark: value })

export const backdropOverlaySchema = z.strictObject({
  // Up to 0,95: the resolver raises it for the text to read (plan 109, §J, Оф33).
  dim: range(0, 0.95),
  vignette: range(0, 0.6),
  grain: range(0, 0.06),
  tint: pair(hex).nullable(),
  tintStrength: range(0, 0.6),
})

export const backdropTokensSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('solid'), color: pair(hex) }),
  z.strictObject({
    kind: z.literal('gradient'),
    type: z.enum(['linear', 'radial', 'conic', 'mesh']),
    angle: range(0, 360),
    center: z.enum(['center', 'top', 'top-left', 'top-right', 'bottom']),
    stops: pair(z.array(hex).min(2).max(4)),
    drift: z.enum(['off', 'slow']),
    overlay: backdropOverlaySchema,
  }),
  z.strictObject({
    kind: z.literal('pattern'),
    pattern: z.enum(['dots', 'grid', 'lines', 'diagonal', 'checks', 'cross']),
    ink: pair(hex),
    base: pair(hex),
    scale: range(8, 64),
    weight: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    strength: range(0.03, 0.2),
    angle: range(0, 180),
    overlay: backdropOverlaySchema,
  }),
  z.strictObject({
    kind: z.literal('image'),
    src: z.string().regex(IMAGE_SRC_PATTERN),
    average: hex,
    fit: z.enum(['cover', 'contain']),
    focusX: range(0, 100),
    focusY: range(0, 100),
    blur: range(0, 24),
    grayscale: z.boolean(),
    overlay: backdropOverlaySchema,
  }),
  z.strictObject({
    kind: z.literal('motion'),
    preset: z.enum(['drift', 'aurora', 'waves', 'snow']),
    colors: pair(z.array(hex).min(2).max(3)),
    speed: range(0.2, 1),
    intensity: range(0.2, 1),
    scale: range(0.5, 2),
    cursor: z.boolean(),
    overlay: backdropOverlaySchema,
  }),
])

/** The tokens when they match ui's grammar, otherwise `null` (the caller paints a solid colour). */
export function parseBackdropTokens(input: unknown): BackdropTokens | null {
  const parsed = backdropTokensSchema.safeParse(input)
  return parsed.success ? (parsed.data as BackdropTokens) : null
}
