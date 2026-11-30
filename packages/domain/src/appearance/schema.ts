import { z } from 'zod'

import { bodyFontIds, headingFontIds, monoFontIds } from './fonts.ts'
import {
  adjustmentReasons,
  appearanceSchemes,
  backgroundKinds,
  gradientCenters,
  gradientTypes,
  motionPresetIds,
  patternIds,
} from './ids.ts'
import type { ResolvedAppearance } from './types.ts'

export {
  adjustmentReasons,
  appearanceSchemes,
  backgroundKinds,
  gradientCenters,
  gradientTypes,
  motionPresetIds,
  patternIds,
}
export type {
  AdjustmentReason,
  AppearanceScheme,
  BackgroundKind,
  GradientCenter,
  GradientType,
  MotionPresetId,
  PatternId,
} from './ids.ts'

// `AppearanceSpec v1` — what the cabinet's look of an account stores (docs/plan/109-appearance.md,
// §A.2, §B.1, Оф3). Only `#rrggbb`, finite numbers with a range and a step, and ids of lists: no
// CSS, no `url()`, no `var()`, no `color-mix()` and no address anywhere. Every object is strict.

/** A stored colour: lowercase `#rrggbb`. */
export const HEX = /^#[0-9a-f]{6}$/
export const hexSchema = z.string().regex(HEX)
/** A colour at an edge (tRPC, MCP): `#RRGGBB` or `RRGGBB` in any case, stored lowercase with `#`. */
export const hexInSchema = z
  .string()
  .regex(/^#?[0-9a-fA-F]{6}$/)
  .transform((value) => `#${value.replace('#', '').toLowerCase()}`)

/** A number from `min` to `max` in steps of `by` (finite: zod 4 refuses NaN and ±Infinity). */
export const stepped = (min: number, max: number, by: number) =>
  z
    .number()
    .min(min)
    .max(max)
    .refine((value) => Math.abs(Math.round((value - min) / by) * by + min - value) < 1e-9, {
      message: `a number from ${min} to ${max} in steps of ${by}`,
    })

const utf8Bytes = (value: string) => new TextEncoder().encode(value).byteLength

export const appearancePresetIds = [
  'raditi',
  'graphite',
  'sea',
  'forest',
  'plum',
  'sand',
  'paper',
  'midnight',
  'aurora',
  'contrast',
  'large-text',
  'calm',
  'new-year',
] as const
export type AppearancePresetId = (typeof appearancePresetIds)[number]

/** The roles the client may set one by one in «Тонкая настройка» (§A.4); the agent never does. */
export const appearanceRoleIds = [
  'ground',
  'background',
  'surface',
  'text',
  'textMuted',
  'divider',
  'outline',
  'accent',
  'accentText',
  'highlight',
  'focus',
  'bubble',
] as const
export type AppearanceRoleId = (typeof appearanceRoleIds)[number]

const roleOverridesSchema = z.strictObject({
  ground: hexSchema.optional(),
  background: hexSchema.optional(),
  surface: hexSchema.optional(),
  text: hexSchema.optional(),
  textMuted: hexSchema.optional(),
  divider: hexSchema.optional(),
  outline: hexSchema.optional(),
  accent: hexSchema.optional(),
  accentText: hexSchema.optional(),
  highlight: hexSchema.optional(),
  focus: hexSchema.optional(),
  bubble: hexSchema.optional(),
})
export type AppearanceRoleOverrides = z.infer<typeof roleOverridesSchema>

/** The roles a colour of the background may follow: resolved for each scheme on its own (§B.1). */
export const colourRoleRefs = [
  'ground',
  'background',
  'surface',
  'text',
  'accent',
  'accentText',
  'highlight',
  'accentSoft',
  'markerSoft',
] as const
export type ColourRoleRef = (typeof colourRoleRefs)[number]

type HexSchema = z.ZodType<string, string>

const colourValueOf = (hex: HexSchema) =>
  z.union([
    hex,
    z.strictObject({ role: z.enum(colourRoleRefs) }),
    z.strictObject({ light: hex, dark: hex }),
  ])

/** A colour of the background: a hex for both schemes, a role, or a hex for each scheme. */
export const colourValueSchema = colourValueOf(hexSchema)
export type ColourValue = z.infer<typeof colourValueSchema>

const overlayOf = (hex: HexSchema) =>
  z.strictObject({
    // A layer of the scheme's background colour.
    dim: stepped(0, 0.7, 0.05).optional(),
    vignette: stepped(0, 0.6, 0.05).optional(),
    // A static texture, never one per frame.
    grain: stepped(0, 0.06, 0.01).optional(),
    tint: colourValueOf(hex).optional(),
    tintStrength: stepped(0, 0.6, 0.05).optional(),
  })

const backgroundOf = (hex: HexSchema) => {
  const colour = colourValueOf(hex)
  const overlay = overlayOf(hex)
  return z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('solid'), color: colour.optional() }),
    z.strictObject({
      kind: z.literal('gradient'),
      type: z.enum(gradientTypes),
      angle: stepped(0, 345, 15).optional(),
      center: z.enum(gradientCenters).optional(),
      stops: z.array(colour).min(2).max(4).optional(),
      drift: z.enum(['off', 'slow']).optional(),
      overlay: overlay.optional(),
    }),
    z.strictObject({
      kind: z.literal('pattern'),
      pattern: z.enum(patternIds),
      ink: colour.optional(),
      base: colour.optional(),
      scale: stepped(8, 64, 2).optional(),
      weight: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
      strength: stepped(0.03, 0.2, 0.01).optional(),
      angle: stepped(0, 165, 15).optional(),
      overlay: overlay.optional(),
    }),
    z.strictObject({
      kind: z.literal('image'),
      imageId: z.uuid(),
      fit: z.enum(['cover', 'contain']).optional(),
      focusX: z.number().int().min(0).max(100).optional(),
      focusY: z.number().int().min(0).max(100).optional(),
      blur: z.number().int().min(0).max(24).optional(),
      grayscale: z.boolean().optional(),
      overlay: overlay.optional(),
    }),
    z.strictObject({
      kind: z.literal('motion'),
      preset: z.enum(motionPresetIds),
      colors: z.array(colour).min(2).max(3).optional(),
      speed: stepped(0.2, 1, 0.05).optional(),
      intensity: stepped(0.2, 1, 0.05).optional(),
      scale: stepped(0.5, 2, 0.1).optional(),
      // `aurora` only.
      cursor: z.boolean().optional(),
      overlay: overlay.optional(),
    }),
  ])
}

export const overlaySchema = overlayOf(hexSchema)
export type AppearanceOverlay = z.infer<typeof overlaySchema>
/** The background behind the cards (§B.1); absent — the solid ground of today. */
export const backgroundSchema = backgroundOf(hexSchema)
/** The same at an edge (MCP, tRPC): colours in any case, stored lowercase. */
export const backgroundInSchema = backgroundOf(hexInSchema)
export type AppearanceBackground = z.infer<typeof backgroundSchema>

export const colorsSchema = z.strictObject({
  accent: hexSchema.optional(),
  highlight: hexSchema.optional(),
  neutral: hexSchema.optional(),
  tint: stepped(0, 1.5, 0.05).optional(),
  contrast: z.enum(['standard', 'high']).optional(),
})
export const textSchema = z.strictObject({
  body: z.enum(bodyFontIds).optional(),
  heading: z.enum(headingFontIds).optional(),
  mono: z.enum(monoFontIds).optional(),
  headingWeight: z.union([z.literal(500), z.literal(600), z.literal(700)]).optional(),
  size: z.enum(['standard', 'large', 'larger']).optional(),
})
export const shapeSchema = z.strictObject({
  corners: z.enum(['sharp', 'soft', 'standard', 'round']).optional(),
  buttons: z.enum(['pill', 'rounded']).optional(),
  borders: z.enum(['hairline', 'strong', 'none']).optional(),
  shadows: z.enum(['none', 'soft', 'lifted']).optional(),
  surfaces: z.enum(['solid', 'tinted']).optional(),
})
export const focusSchema = z.strictObject({
  ring: z.enum(['accent', 'contrast']).optional(),
  width: z.union([z.literal(2), z.literal(3)]).optional(),
})
export const motionSchema = z.strictObject({
  interface: z.enum(['standard', 'calm', 'reduced']).optional(),
})
export const chatSchema = z.strictObject({
  userBubble: z.enum(['soft', 'accent', 'outline', 'filled']).optional(),
  agentBubble: z.enum(['plain', 'card']).optional(),
  width: z.enum(['narrow', 'standard', 'wide']).optional(),
  wallpaper: z.boolean().optional(),
})
export const frameSchema = z.strictObject({
  gap: z.union([z.literal(10), z.literal(16), z.literal(24), z.literal(32)]).optional(),
})

const specShape = {
  v: z.literal(1),
  // Absent — `raditi`.
  preset: z.enum(appearancePresetIds).optional(),
  // Absent — `device`.
  scheme: z.enum(appearanceSchemes).optional(),
  colors: colorsSchema.optional(),
  roles: z
    .strictObject({ light: roleOverridesSchema.optional(), dark: roleOverridesSchema.optional() })
    .optional(),
  text: textSchema.optional(),
  shape: shapeSchema.optional(),
  focus: focusSchema.optional(),
  motion: motionSchema.optional(),
  chat: chatSchema.optional(),
  frame: frameSchema.optional(),
  // Absent — the solid ground of today.
  background: backgroundSchema.optional(),
}

/** The bytes of a stored look at most (the CHECK of `user_appearance.spec`). */
export const APPEARANCE_SPEC_BYTES = 8192

export const appearanceSpecSchema = z
  .strictObject(specShape)
  .refine((spec) => utf8Bytes(JSON.stringify(spec)) <= APPEARANCE_SPEC_BYTES, {
    message: 'the look takes more than 8 KiB',
  })
export type AppearanceSpec = z.infer<typeof appearanceSpecSchema>

/** The parts of a look a reset may name (§C.2). */
export const appearanceParts = [
  'scheme',
  'colors',
  'text',
  'shape',
  'focus',
  'motion',
  'chat',
  'frame',
  'background',
] as const
export type AppearancePart = (typeof appearanceParts)[number]

// ---------------------------------------------------------------------------------------------
// The output of the resolver, checked by web before `@repo/ui` gets it (§0.2, И1)
// ---------------------------------------------------------------------------------------------

const resolvedHex = z.string().regex(HEX)
/** The text form of rgbaOf(): `rgba(36, 23, 16, 0.38)` — the grammar `@repo/ui` checks again. */
export const RGBA = /^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (?:0|1|0?\.\d{1,4})\)$/
const resolvedRgba = z.string().regex(RGBA)
const resolvedColour = z.union([resolvedHex, resolvedRgba])
const opacity = z.number().min(0).max(1)
const pair = <T extends z.ZodType>(value: T) => z.strictObject({ light: value, dark: value })

const resolvedSchemeSchema = z.strictObject({
  ground: resolvedHex,
  background: resolvedHex,
  surface: resolvedHex,
  plate: resolvedHex,
  text: resolvedHex,
  textMuted: resolvedHex,
  textDisabled: resolvedRgba,
  divider: resolvedHex,
  outline: resolvedHex,
  accent: resolvedHex,
  onAccent: resolvedHex,
  accentHover: resolvedHex,
  accentText: resolvedHex,
  onAccentText: resolvedHex,
  accentSoft: resolvedHex,
  highlight: resolvedHex,
  onHighlight: resolvedHex,
  markerSoft: resolvedHex,
  focus: resolvedHex,
  bubble: resolvedHex.nullable(),
  onBubble: resolvedHex,
  bubbleBorder: resolvedHex.nullable(),
  success: resolvedHex,
  onSuccess: resolvedHex,
  error: resolvedHex,
  onError: resolvedHex,
  warning: resolvedHex,
  onWarning: resolvedHex,
  info: resolvedHex,
  onInfo: resolvedHex,
  dots: z.strictObject({
    ok: resolvedHex,
    waiting: resolvedHex,
    broken: resolvedHex,
    off: resolvedHex,
  }),
  action: z.strictObject({
    active: resolvedColour,
    hover: resolvedColour,
    selected: resolvedColour,
    disabled: resolvedColour,
    disabledBackground: resolvedColour,
    focus: resolvedColour,
    hoverOpacity: opacity,
    selectedOpacity: opacity,
    disabledOpacity: opacity,
    focusOpacity: opacity,
    activatedOpacity: opacity,
  }),
  shadowSoft: resolvedRgba,
  shadowStrong: resolvedRgba,
})

const resolvedOverlaySchema = z.strictObject({
  // The resolver raises it past the client's 0,7 for the text to read (plan 109, §J, Оф33).
  dim: z.number().min(0).max(0.95),
  vignette: z.number().min(0).max(0.6),
  grain: z.number().min(0).max(0.06),
  tint: pair(resolvedHex).nullable(),
  tintStrength: z.number().min(0).max(0.6),
})

const resolvedBackgroundSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('solid'), color: pair(resolvedHex) }),
  z.strictObject({
    kind: z.literal('gradient'),
    type: z.enum(gradientTypes),
    angle: z.number().int().min(0).max(345),
    center: z.enum(gradientCenters),
    stops: pair(z.array(resolvedHex).min(2).max(4)),
    drift: z.enum(['off', 'slow']),
    overlay: resolvedOverlaySchema,
  }),
  z.strictObject({
    kind: z.literal('pattern'),
    pattern: z.enum(patternIds),
    ink: pair(resolvedHex),
    base: pair(resolvedHex),
    scale: z.number().int().min(8).max(64),
    weight: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    strength: z.number().min(0.03).max(0.2),
    angle: z.number().int().min(0).max(165),
    overlay: resolvedOverlaySchema,
  }),
  z.strictObject({
    kind: z.literal('image'),
    imageId: z.uuid(),
    average: resolvedHex,
    fit: z.enum(['cover', 'contain']),
    focusX: z.number().int().min(0).max(100),
    focusY: z.number().int().min(0).max(100),
    blur: z.number().int().min(0).max(24),
    grayscale: z.boolean(),
    overlay: resolvedOverlaySchema,
  }),
  z.strictObject({
    kind: z.literal('motion'),
    preset: z.enum(motionPresetIds),
    colors: pair(z.array(resolvedHex).min(2).max(3)),
    speed: z.number().min(0.2).max(1),
    intensity: z.number().min(0.2).max(1),
    scale: z.number().min(0.5).max(2),
    cursor: z.boolean(),
    overlay: resolvedOverlaySchema,
  }),
])

const adjustmentValue = z
  .string()
  .regex(/^[#0-9a-z._-]{1,32}$/)
  .nullable()

export const adjustmentSchema = z.strictObject({
  scheme: z.enum(['light', 'dark']).nullable(),
  role: z
    .string()
    .regex(/^[a-zA-Z.]{1,40}$/)
    .nullable(),
  from: adjustmentValue,
  to: adjustmentValue,
  why: z.enum(adjustmentReasons),
})

/** The strict grammar of a resolver's output: web checks it before `@repo/ui` gets the tokens. */
export const resolvedAppearanceSchema: z.ZodType<ResolvedAppearance> = z.strictObject({
  v: z.literal(1),
  isDefault: z.boolean(),
  scheme: z.enum(appearanceSchemes),
  light: resolvedSchemeSchema,
  dark: resolvedSchemeSchema,
  text: z.strictObject({
    body: z.enum(bodyFontIds),
    heading: z.enum(headingFontIds),
    mono: z.enum(monoFontIds),
    headingWeight: z.union([z.literal(500), z.literal(600), z.literal(700)]),
    scale: z.union([z.literal(1), z.literal(1.125), z.literal(1.25)]),
  }),
  shape: z.strictObject({
    radiusScale: z.union([z.literal(0.4), z.literal(0.7), z.literal(1), z.literal(1.3)]),
    buttons: z.enum(['pill', 'rounded']),
    borders: z.enum(['hairline', 'strong', 'none']),
    shadows: z.enum(['none', 'soft', 'lifted']),
    surfaces: z.enum(['solid', 'tinted']),
  }),
  focus: z.strictObject({
    ring: z.enum(['accent', 'contrast']),
    width: z.union([z.literal(2), z.literal(3)]),
  }),
  motion: z.strictObject({
    interface: z.enum(['standard', 'calm', 'reduced']),
    scale: z.union([z.literal(1), z.literal(1.5), z.literal(0)]),
  }),
  chat: z.strictObject({
    userBubble: z.enum(['soft', 'accent', 'outline', 'filled']),
    agentBubble: z.enum(['plain', 'card']),
    width: z.union([z.literal(680), z.literal(780), z.literal(960)]),
    wallpaper: z.boolean(),
  }),
  frame: z.strictObject({
    gap: z.union([z.literal(10), z.literal(16), z.literal(24), z.literal(32)]),
  }),
  background: resolvedBackgroundSchema,
  adjustments: z.array(adjustmentSchema).max(64),
})
