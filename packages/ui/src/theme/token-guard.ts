import { z } from 'zod'

import { backdropTokensSchema } from '../backdrop/backdrop-schema.ts'
import { defaultAppThemeTokens, type AppThemeTokens } from './app-theme-tokens.ts'
import { BODY_FONT_IDS, HEADING_FONT_IDS, MONO_FONT_IDS } from './font-stacks.ts'

// Ui's own grammar for the tokens (plan 109, И1). apps/web checked them with the schema of
// `@repo/domain` already; ui imports no other package (`ui-is-pure`), so it checks them again
// before any value reaches CSS. Only a hex, an `rgba()` of four numbers, a finite number in its
// range or an id from a closed list passes. Strict objects: an extra key fails as well.

const HEX = /^#[0-9a-f]{6}$/
const RGBA = /^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (?:0|1|0?\.\d{1,4})\)$/

const hex = z.string().regex(HEX)
/** A hex, or a translucent colour in the textual format of tokens.ts. */
const paint = z.union([
  hex,
  z
    .string()
    .regex(RGBA)
    .refine((value) =>
      (value.match(/\d+/g) ?? []).slice(0, 3).every((channel) => Number(channel) <= 255),
    ),
])
const opacity = z.number().min(0).max(1)

const schemeTokensSchema = z.strictObject({
  ground: hex,
  background: hex,
  surface: hex,
  plate: hex,
  text: hex,
  textMuted: hex,
  textDisabled: paint,
  divider: hex,
  outline: hex,
  accent: hex,
  onAccent: hex,
  accentHover: hex,
  accentText: hex,
  onAccentText: hex,
  accentSoft: hex,
  highlight: hex,
  onHighlight: hex,
  markerSoft: hex,
  focus: hex,
  bubble: hex.nullable(),
  onBubble: hex,
  bubbleBorder: hex.nullable(),
  success: hex,
  onSuccess: hex,
  error: hex,
  onError: hex,
  warning: hex,
  onWarning: hex,
  info: hex,
  onInfo: hex,
  dots: z.strictObject({ ok: hex, waiting: hex, broken: hex, off: hex }),
  action: z.strictObject({
    active: paint,
    hover: paint,
    selected: paint,
    disabled: paint,
    disabledBackground: paint,
    focus: paint,
    hoverOpacity: opacity,
    selectedOpacity: opacity,
    disabledOpacity: opacity,
    focusOpacity: opacity,
    activatedOpacity: opacity,
  }),
  shadowSoft: paint,
  shadowStrong: paint,
})

/** The grammar of `AppThemeTokens`; `z.number()` takes neither NaN nor ±Infinity. */
export const appThemeTokensSchema = z.strictObject({
  light: schemeTokensSchema,
  dark: schemeTokensSchema,
  fonts: z.strictObject({
    body: z.enum(BODY_FONT_IDS),
    heading: z.enum(HEADING_FONT_IDS),
    mono: z.enum(MONO_FONT_IDS),
  }),
  headingWeight: z.union([z.literal(500), z.literal(600), z.literal(700)]),
  textScale: z.union([z.literal(1), z.literal(1.125), z.literal(1.25)]),
  radiusScale: z.number().min(0.4).max(1.3),
  buttons: z.enum(['pill', 'rounded']),
  borders: z.enum(['hairline', 'strong', 'none']),
  shadows: z.enum(['none', 'soft', 'lifted']),
  focusWidth: z.union([z.literal(2), z.literal(3)]),
  motion: z.strictObject({ scale: z.number().min(0).max(1.5), reduced: z.boolean() }),
  chat: z.strictObject({
    width: z.number().int().min(480).max(1200),
    userBubble: z.enum(['soft', 'accent', 'outline', 'filled']),
    agentBubble: z.enum(['plain', 'card']),
    wallpaper: z.boolean(),
  }),
  gap: z.union([z.literal(10), z.literal(16), z.literal(24), z.literal(32)]),
  backdrop: backdropTokensSchema,
})

// The same tokens are checked on every rebuild of the theme: one parse per object is enough.
const checked = new WeakMap<object, AppThemeTokens>()

/**
 * The tokens when they match ui's grammar, otherwise the platform's look. A rejection is logged
 * without the offending value: it may be someone's attempt at CSS.
 *
 * Tokens are values: the result is a checked copy, kept per input object, so a changed
 * appearance must be a new object (a mutated one would keep its first verdict).
 */
export function safeTokens(tokens: unknown): AppThemeTokens {
  if (tokens === defaultAppThemeTokens) return defaultAppThemeTokens
  if (!tokens || typeof tokens !== 'object') return rejected(null)
  const known = checked.get(tokens)
  if (known) return known
  let parsed: ReturnType<typeof appThemeTokensSchema.safeParse>
  try {
    parsed = appThemeTokensSchema.safeParse(tokens)
  } catch {
    // A getter that throws, a proxy: nothing a plain JSON object does.
    return rejected(null)
  }
  const safe = parsed.success ? (parsed.data as AppThemeTokens) : rejected(parsed.error)
  checked.set(tokens, safe)
  return safe
}

function rejected(error: z.ZodError | null): AppThemeTokens {
  // Paths are made of the schema's own keys (strict objects stop at an unknown one): no input.
  const where = error?.issues[0]?.path.map(String).join('.') ?? ''
  console.error(`appearance_tokens_rejected${where ? ` at ${where}` : ''}`)
  return defaultAppThemeTokens
}
