import type { BodyFontId, HeadingFontId, MonoFontId } from './fonts.ts'
import type {
  AdjustmentReason,
  AppearanceScheme,
  GradientCenter,
  GradientType,
  MotionPresetId,
  PatternId,
} from './ids.ts'

// The output of the resolver (docs/plan/109-appearance.md, §A.9): what web maps to the tokens of
// `@repo/ui`. A scheme, an overlay and a gradient, pattern or motion background are copied whole,
// so their field names are those of the tokens (`apps/web/src/lib/appearance/parity.test.ts`).

export type SchemeId = 'light' | 'dark'
export type SchemePair<T> = { light: T; dark: T }

/** Every value is lowercase `#rrggbb` unless noted. */
export interface ResolvedScheme {
  ground: string
  background: string
  surface: string
  plate: string
  text: string
  textMuted: string
  /** `rgba(r, g, b, a)`. */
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
  /** null — the bubble of today: `action.selected` over `surface`. */
  bubble: string | null
  onBubble: string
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
  /** Strings are `rgba(r, g, b, a)` or `#rrggbb`, as `tokens.ts` `actionColors` has them. */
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
  /** `rgba(r, g, b, a)`. */
  shadowSoft: string
  shadowStrong: string
}

export interface ResolvedOverlay {
  dim: number
  vignette: number
  grain: number
  tint: SchemePair<string> | null
  tintStrength: number
}

export type ResolvedBackground =
  | { kind: 'solid'; color: SchemePair<string> }
  | {
      kind: 'gradient'
      type: GradientType
      angle: number
      center: GradientCenter
      stops: SchemePair<string[]>
      drift: 'off' | 'slow'
      overlay: ResolvedOverlay
    }
  | {
      kind: 'pattern'
      pattern: PatternId
      ink: SchemePair<string>
      base: SchemePair<string>
      scale: number
      weight: 1 | 2 | 3
      strength: number
      angle: number
      overlay: ResolvedOverlay
    }
  | {
      kind: 'image'
      imageId: string
      average: string
      fit: 'cover' | 'contain'
      focusX: number
      focusY: number
      blur: number
      grayscale: boolean
      overlay: ResolvedOverlay
    }
  | {
      kind: 'motion'
      preset: MotionPresetId
      colors: SchemePair<string[]>
      speed: number
      intensity: number
      scale: number
      cursor: boolean
      overlay: ResolvedOverlay
    }

/** A value the client, a ready look or the agent set that the resolver changed, and why. */
export interface Adjustment {
  scheme: SchemeId | null
  /** A role (`accent`, `text`…), `shape.borders`, `background`, `background.speed`…; null — all. */
  role: string | null
  from: string | null
  to: string | null
  why: AdjustmentReason
}

export interface ResolvedAppearance {
  v: 1
  /** The look «Радити» of the platform: no spec, or one equal to the defaults, or a broken one. */
  isDefault: boolean
  scheme: AppearanceScheme
  light: ResolvedScheme
  dark: ResolvedScheme
  text: {
    body: BodyFontId
    heading: HeadingFontId
    mono: MonoFontId
    headingWeight: 500 | 600 | 700
    scale: 1 | 1.125 | 1.25
  }
  shape: {
    radiusScale: 0.4 | 0.7 | 1 | 1.3
    buttons: 'pill' | 'rounded'
    borders: 'hairline' | 'strong' | 'none'
    shadows: 'none' | 'soft' | 'lifted'
    surfaces: 'solid' | 'tinted'
  }
  focus: { ring: 'accent' | 'contrast'; width: 2 | 3 }
  motion: { interface: 'standard' | 'calm' | 'reduced'; scale: 1 | 1.5 | 0 }
  chat: {
    userBubble: 'soft' | 'accent' | 'outline' | 'filled'
    agentBubble: 'plain' | 'card'
    width: 680 | 780 | 960
    wallpaper: boolean
  }
  frame: { gap: 10 | 16 | 24 | 32 }
  background: ResolvedBackground
  adjustments: Adjustment[]
}
