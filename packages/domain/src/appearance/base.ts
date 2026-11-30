// The look «Радити» — the roles of both schemes exactly as `packages/ui/src/theme/tokens.ts` and
// `create-app-theme.ts` paint the cabinet today (docs/plan/109-appearance.md, §A.1, И8). The
// `color-mix()` roles of tokens.ts are written here as the hex a browser computes in sRGB
// (mixSrgb), the alpha roles in the text form of tokens.ts `alpha()`. A test of this package
// recomputes every derived value from the tokens; a test of `apps/web` checks the whole table
// against `@repo/ui` (domain may not import ui, ui may not import domain).

/** The brand colours of tokens.ts `brandColors`, lowercase. */
export const brandHex = Object.freeze({
  paper: '#fff8ec',
  paper2: '#f3e7d5',
  card: '#fffcf5',
  ink: '#241710',
  ink2: '#352217',
  graphite: '#695547',
  rule: '#e1cdb6',
  marker: '#ffc547',
  accent: '#ff6b24',
  accentText: '#a63d12',
  accentLight: '#ffb86b',
  ok: '#79573b',
  onInk: '#c6ae95',
  ruleInk: '#5a3c28',
  snow: '#fff1de',
  white: '#ffffff',
})

/** The seeds that give the look «Радити» (§A.3): what «Цвета» show by default. */
export const DEFAULT_SEEDS = Object.freeze({
  accent: brandHex.accent,
  highlight: brandHex.marker,
  neutral: brandHex.paper2,
  tint: 1,
  contrast: 'standard' as const,
})

/** The roles of one scheme of «Радити» that the resolver derives the rest from. */
export interface BaseScheme {
  ground: string
  background: string
  surface: string
  text: string
  textMuted: string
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
  success: string
  onSuccess: string
  error: string
  onError: string
  warning: string
  onWarning: string
  dots: { ok: string; waiting: string; broken: string; off: string }
  /** The opacities of MUI `action.*` (tokens.ts `actionColors`). */
  opacity: {
    active: number | null
    hover: number
    selected: number
    disabled: number
    disabledBackground: number
    focus: number
    disabledOpacity: number
    activatedOpacity: number
  }
}

/** The dots of statuses (tokens.ts `statusDotColors`): the same in both schemes. */
const dots = Object.freeze({ ok: '#2e9f62', waiting: '#c77f0a', broken: '#d9482b', off: '#8c8072' })

export const RADITI_BASE: Readonly<{ light: BaseScheme; dark: BaseScheme }> = Object.freeze({
  light: Object.freeze({
    // `cabinetGround` of cabinet-shell.tsx from `md`.
    ground: brandHex.paper2,
    background: brandHex.paper,
    surface: brandHex.card,
    text: brandHex.ink,
    textMuted: brandHex.graphite,
    divider: brandHex.rule,
    // `ruleStrong`: color-mix(in srgb, graphite 70%, rule).
    outline: '#8d7968',
    accent: brandHex.accent,
    onAccent: brandHex.ink,
    // `accentHover`: color-mix(in srgb, accent 65%, marker).
    accentHover: '#ff8b30',
    accentText: brandHex.accentText,
    onAccentText: brandHex.white,
    // `accentSoft`: color-mix(in srgb, accent 16%, paper).
    accentSoft: '#ffe1cc',
    highlight: brandHex.marker,
    onHighlight: brandHex.ink,
    // `markerSoft`: color-mix(in srgb, marker 70%, paper).
    markerSoft: '#ffd479',
    success: brandHex.ok,
    onSuccess: brandHex.white,
    error: '#9c3d26',
    onError: brandHex.white,
    warning: '#92551e',
    onWarning: brandHex.white,
    dots,
    opacity: Object.freeze({
      active: 0.54,
      hover: 0.04,
      selected: 0.08,
      disabled: 0.26,
      disabledBackground: 0.12,
      focus: 0.12,
      disabledOpacity: 0.38,
      activatedOpacity: 0.12,
    }),
  }),
  dark: Object.freeze({
    ground: brandHex.ink,
    background: brandHex.ink,
    surface: brandHex.ink2,
    text: brandHex.snow,
    textMuted: brandHex.onInk,
    divider: brandHex.ruleInk,
    // The outline of a control on a dark surface (§A.4): onInk, 3:1 and more on ink and ink2.
    outline: brandHex.onInk,
    accent: brandHex.accent,
    onAccent: brandHex.ink,
    accentHover: '#ff8b30',
    accentText: brandHex.accentLight,
    onAccentText: brandHex.ink,
    // color-mix(in srgb, accent 16%, ink): the dark scheme's own background (§A.3).
    accentSoft: '#472413',
    highlight: brandHex.marker,
    onHighlight: brandHex.ink,
    // color-mix(in srgb, marker 70%, ink).
    markerSoft: '#bd9137',
    success: '#d6b495',
    onSuccess: brandHex.ink,
    error: '#f09b7c',
    onError: brandHex.ink,
    warning: '#e6ba7e',
    onWarning: brandHex.ink,
    dots,
    opacity: Object.freeze({
      // `action.active` of the dark scheme is the text colour itself, not an alpha of it.
      active: null,
      hover: 0.08,
      selected: 0.16,
      disabled: 0.3,
      disabledBackground: 0.12,
      focus: 0.12,
      disabledOpacity: 0.38,
      activatedOpacity: 0.24,
    }),
  }),
})

/** `text.disabled` (tokens.ts `inkMuted` / `snowMuted`) and the two shadows: alphas. */
export const BASE_ALPHAS = Object.freeze({
  textDisabled: 0.38,
  shadowSoft: 0.24,
  shadowStrong: 0.45,
})

/** The share of the accent in `accentHover`, `accentSoft`; of the highlight in `markerSoft`. */
export const MIX_SHARES = Object.freeze({
  accentHover: 0.65,
  accentSoft: 0.16,
  markerSoft: 0.7,
  /** «Карточки с оттенком» (§A.5): the share of the accent in a tinted surface. */
  tintedSurface: 0.04,
})
