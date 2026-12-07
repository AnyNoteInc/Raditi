import type { BackdropTokens } from '../backdrop/backdrop-tokens.ts'
import {
  actionColors,
  brandColorRoles,
  brandColors,
  semanticColors,
  statusDotColors,
} from './tokens.ts'

/**
 * The colours of one scheme, already resolved and checked (plan 109, §E.3). Every value is a
 * lowercase `#rrggbb`, except `textDisabled`, the strings of `action` and the shadows, which may
 * be `rgba(r, g, b, a)`. The field names are those of `ResolvedScheme` in `@repo/domain`, which
 * ui does not import: apps/web copies one into the other, and its `parity.test.ts` holds the two
 * sets of names equal.
 */
export type SchemeTokens = {
  ground: string
  background: string
  surface: string
  plate: string
  text: string
  textMuted: string
  textDisabled: string
  divider: string
  outline: string
  accent: string
  onAccent: string
  accentHover: string
  accentText: string
  onAccentText: string
  accentSoft: string
  highlight: string
  onHighlight: string
  markerSoft: string
  focus: string
  /** `null` keeps today's bubble: the selection tint over the surface. */
  bubble: string | null
  onBubble: string
  /** `null`: no border. */
  bubbleBorder: string | null
  success: string
  onSuccess: string
  error: string
  onError: string
  warning: string
  onWarning: string
  info: string
  onInfo: string
  dots: { ok: string; waiting: string; broken: string; off: string }
  action: {
    active: string
    hover: string
    selected: string
    disabled: string
    disabledBackground: string
    focus: string
    hoverOpacity: number
    selectedOpacity: number
    disabledOpacity: number
    focusOpacity: number
    activatedOpacity: number
  }
  shadowSoft: string
  shadowStrong: string
}

/** Everything ui needs to paint the cabinet in an account's appearance. */
export type AppThemeTokens = {
  light: SchemeTokens
  dark: SchemeTokens
  /** Ids, keys of `FONT_STACKS`. */
  fonts: { body: string; heading: string; mono: string }
  headingWeight: 500 | 600 | 700
  textScale: 1 | 1.125 | 1.25
  radiusScale: number
  buttons: 'pill' | 'rounded'
  borders: 'hairline' | 'strong' | 'none'
  shadows: 'none' | 'soft' | 'lifted'
  focusWidth: 2 | 3
  motion: { scale: number; reduced: boolean }
  chat: {
    width: number
    userBubble: 'soft' | 'accent' | 'outline' | 'filled'
    agentBubble: 'plain' | 'card'
    wallpaper: boolean
  }
  gap: 10 | 16 | 24 | 32
  backdrop: BackdropTokens
}

function channelsOf(hex: string): number[] {
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
}

function hexOf(channels: readonly number[]): string {
  return `#${channels.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`
}

/** `color-mix(in srgb, a share, b)` as a browser paints it, rounded to a hex. */
function mixed(first: string, share: number, second: string): string {
  const [from, to] = [channelsOf(first), channelsOf(second)]
  return hexOf(from.map((value, index) => value * share + (to[index] ?? 0) * (1 - share)))
}

/** The same text as `alpha()` in tokens.ts writes. */
function translucent(hex: string, opacity: number): string {
  return `rgba(${channelsOf(hex).join(', ')}, ${opacity})`
}

const lower = (hex: string) => hex.toLowerCase()

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFreeze(inner)
    Object.freeze(value)
  }
  return value
}

const ink = lower(brandColors.ink)
const snow = lower(brandColors.snow)
const white = lower(brandColors.white)
const accent = lower(brandColors.accent)
const marker = lower(brandColors.marker)
const dots = {
  ok: lower(statusDotColors.ok),
  waiting: lower(statusDotColors.waiting),
  broken: lower(statusDotColors.broken),
  off: lower(statusDotColors.off),
}
// accentHover in tokens.ts: color-mix(in srgb, accent 65%, marker).
const accentHover = mixed(accent, 0.65, marker)

const lightScheme: SchemeTokens = {
  ground: lower(brandColors.paper2),
  background: lower(brandColors.paper),
  surface: lower(brandColors.card),
  plate: lower(brandColors.card),
  text: ink,
  textMuted: lower(brandColors.graphite),
  textDisabled: brandColorRoles.inkMuted,
  divider: lower(brandColors.rule),
  // ruleStrong in tokens.ts: color-mix(in srgb, graphite 70%, rule).
  outline: mixed(brandColors.graphite, 0.7, brandColors.rule),
  accent,
  onAccent: lower(brandColorRoles.onAccent),
  accentHover,
  accentText: lower(brandColors.accentText),
  onAccentText: white,
  accentSoft: mixed(accent, 0.16, brandColors.paper),
  highlight: marker,
  onHighlight: ink,
  markerSoft: mixed(marker, 0.7, brandColors.paper),
  focus: lower(brandColors.accentText),
  bubble: null,
  onBubble: ink,
  bubbleBorder: null,
  success: lower(semanticColors.light.success),
  onSuccess: white,
  error: lower(semanticColors.light.error),
  onError: white,
  warning: lower(semanticColors.light.warning),
  onWarning: white,
  info: lower(semanticColors.light.info),
  onInfo: white,
  dots,
  action: {
    active: actionColors.light.active,
    hover: actionColors.light.hover,
    selected: actionColors.light.selected,
    disabled: actionColors.light.disabled,
    disabledBackground: actionColors.light.disabledBackground,
    focus: actionColors.light.focus,
    hoverOpacity: actionColors.light.hoverOpacity,
    selectedOpacity: actionColors.light.selectedOpacity,
    disabledOpacity: actionColors.light.disabledOpacity,
    focusOpacity: actionColors.light.focusOpacity,
    activatedOpacity: actionColors.light.activatedOpacity,
  },
  shadowSoft: translucent(ink, 0.24),
  shadowStrong: translucent(ink, 0.45),
}

const darkScheme: SchemeTokens = {
  ground: ink,
  background: ink,
  surface: lower(brandColors.ink2),
  plate: lower(brandColors.ink2),
  text: snow,
  textMuted: lower(brandColors.onInk),
  textDisabled: brandColorRoles.snowMuted,
  divider: lower(brandColors.ruleInk),
  outline: lower(brandColors.onInk),
  accent,
  onAccent: lower(brandColorRoles.onAccent),
  accentHover,
  accentText: lower(brandColors.accentLight),
  onAccentText: ink,
  accentSoft: mixed(accent, 0.16, ink),
  highlight: marker,
  onHighlight: ink,
  markerSoft: mixed(marker, 0.7, ink),
  focus: lower(brandColors.accentLight),
  bubble: null,
  onBubble: snow,
  bubbleBorder: null,
  success: lower(semanticColors.dark.success),
  onSuccess: ink,
  error: lower(semanticColors.dark.error),
  onError: ink,
  warning: lower(semanticColors.dark.warning),
  onWarning: ink,
  info: lower(semanticColors.dark.info),
  onInfo: ink,
  dots,
  action: {
    active: lower(actionColors.dark.active),
    hover: actionColors.dark.hover,
    selected: actionColors.dark.selected,
    disabled: actionColors.dark.disabled,
    disabledBackground: actionColors.dark.disabledBackground,
    focus: actionColors.dark.focus,
    hoverOpacity: actionColors.dark.hoverOpacity,
    selectedOpacity: actionColors.dark.selectedOpacity,
    disabledOpacity: actionColors.dark.disabledOpacity,
    focusOpacity: actionColors.dark.focusOpacity,
    activatedOpacity: actionColors.dark.activatedOpacity,
  },
  // A shadow darkens in both schemes: ink, as the platform's `--raditi-shadow-*`.
  shadowSoft: translucent(ink, 0.24),
  shadowStrong: translucent(ink, 0.45),
}

/**
 * The look of the platform: today's palettes from tokens.ts, as the resolver in `@repo/domain`
 * returns them for an account without an appearance (`RADITI_RESOLVED`; a parity test in apps/web
 * holds the two equal). Frozen: it is also what the locked surfaces paint.
 */
export const defaultAppThemeTokens: AppThemeTokens = deepFreeze({
  light: lightScheme,
  dark: darkScheme,
  fonts: { body: 'golos', heading: 'unbounded', mono: 'jetbrains-mono' },
  headingWeight: 600,
  textScale: 1,
  radiusScale: 1,
  buttons: 'pill',
  borders: 'hairline',
  shadows: 'none',
  focusWidth: 2,
  motion: { scale: 1, reduced: false },
  chat: { width: 780, userBubble: 'soft', agentBubble: 'plain', wallpaper: false },
  gap: 10,
  backdrop: {
    kind: 'solid',
    color: { light: lower(brandColors.paper2), dark: ink },
  },
})

function sameValue(first: unknown, second: unknown): boolean {
  if (Object.is(first, second)) return true
  if (!first || !second || typeof first !== 'object' || typeof second !== 'object') return false
  if (Array.isArray(first) !== Array.isArray(second)) return false
  const keys = Object.keys(first)
  if (keys.length !== Object.keys(second).length) return false
  return keys.every(
    (key) =>
      Object.hasOwn(second, key) &&
      sameValue((first as Record<string, unknown>)[key], (second as Record<string, unknown>)[key]),
  )
}

/** Whether two sets of tokens paint the same, whatever the order of their keys. */
export function sameAppThemeTokens(first: AppThemeTokens, second: AppThemeTokens): boolean {
  return sameValue(first, second)
}

/** Whether the tokens are the platform's own look. */
export function isDefaultAppThemeTokens(tokens: AppThemeTokens): boolean {
  return sameAppThemeTokens(tokens, defaultAppThemeTokens)
}
