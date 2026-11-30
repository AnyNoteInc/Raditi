import { contrastOfLuminances, luminanceOf, overSrgb, type Rgb } from './colour.ts'
import { WCAG } from './contrast.ts'
import type { ResolvedScheme, SchemeId } from './types.ts'

// The pairs of colours every look keeps in each scheme (docs/plan/109-appearance.md, §A.9, И2): the
// resolver moves colours until they all pass, and a test checks them on the output of thousands of
// specs. The thresholds of `standard` and `high` («Контрастность»).

export type ContrastMode = 'standard' | 'high'

export const contrastThresholds = Object.freeze({
  standard: Object.freeze({
    /** `text`: the floor; the resolver aims at 7 for a derived text. */
    text: WCAG.text,
    textTarget: WCAG.aaa,
    /** `textMuted`, `accentText`, statuses as text, every on-colour. */
    readable: WCAG.text,
    /** `outline`, the border of the main button, `focus` (1.4.11). */
    nonText: WCAG.nonText,
    dots: WCAG.nonText,
    hover: WCAG.hover,
    selected: 1.1,
    divider: 1.15,
  }),
  high: Object.freeze({
    text: WCAG.aaa,
    textTarget: WCAG.aaa,
    readable: WCAG.aaa,
    nonText: WCAG.text,
    dots: WCAG.nonText,
    hover: WCAG.hover,
    selected: 1.2,
    divider: 1.5,
  }),
})
export type ContrastThresholds = (typeof contrastThresholds)[ContrastMode]

/** The polarity of the surfaces (§A.9): the relative luminance a surface keeps in each scheme. */
export const polarityBounds = Object.freeze({
  light: Object.freeze({ min: 0.4 }),
  dark: Object.freeze({ ground: 0.03, background: 0.03, surface: 0.06 }),
})

/** The colour `action.selected` paints over `surface`: a row chosen, the bubble of «Ваши». */
export function selectedOverSurface(scheme: ResolvedScheme): Rgb {
  return overSrgb(scheme.text, scheme.action.selectedOpacity, scheme.surface)
}

export interface AppearancePairCheck {
  scheme: SchemeId
  /** What is checked, e.g. `text/surface`, `onAccent/accentHover`, `polarity/ground`. */
  pair: string
  /** The contrast (or, for polarity, the luminance) measured. */
  value: number
  /** `min` — at least; `max` — at most. */
  bound: { min: number } | { max: number }
  ok: boolean
}

/**
 * Every pair of §A.9 in one resolved scheme with its measure. The resolver uses it for its last
 * check after rounding to hex; the fuzz test for И2.
 */
export function appearancePairChecks(
  id: SchemeId,
  scheme: ResolvedScheme,
  mode: ContrastMode,
): AppearancePairCheck[] {
  const t = contrastThresholds[mode]
  const checks: AppearancePairCheck[] = []
  const y = (colour: string | Rgb) => luminanceOf(colour)
  const contrast = (pair: string, fg: string | Rgb, bg: string | Rgb, min: number) => {
    const value = contrastOfLuminances(y(fg), y(bg))
    checks.push({ scheme: id, pair, value, bound: { min }, ok: value >= min })
  }
  const selected = selectedOverSurface(scheme)
  const grounds = { background: scheme.background, surface: scheme.surface, ground: scheme.ground }

  for (const [name, bg] of Object.entries(grounds)) {
    contrast(`text/${name}`, scheme.text, bg, t.text)
    contrast(`textMuted/${name}`, scheme.textMuted, bg, t.readable)
    contrast(`accentText/${name}`, scheme.accentText, bg, t.readable)
    contrast(`focus/${name}`, scheme.focus, bg, t.nonText)
  }
  contrast('text/selected', scheme.text, selected, t.text)
  for (const name of ['background', 'surface'] as const) {
    const bg = scheme[name]
    for (const status of ['success', 'error', 'warning'] as const)
      contrast(`${status}/${name}`, scheme[status], bg, t.readable)
    contrast(`outline/${name}`, scheme.outline, bg, t.nonText)
    for (const dot of ['ok', 'waiting', 'broken', 'off'] as const)
      contrast(`dots.${dot}/${name}`, scheme.dots[dot], bg, t.dots)
  }
  contrast('onSuccess/success', scheme.onSuccess, scheme.success, t.readable)
  contrast('onError/error', scheme.onError, scheme.error, t.readable)
  contrast('onWarning/warning', scheme.onWarning, scheme.warning, t.readable)
  contrast('onInfo/info', scheme.onInfo, scheme.info, t.readable)
  contrast('onAccentText/accentText', scheme.onAccentText, scheme.accentText, t.readable)
  contrast('onAccent/accent', scheme.onAccent, scheme.accent, t.readable)
  contrast('onAccent/accentHover', scheme.onAccent, scheme.accentHover, t.readable)
  contrast('onHighlight/highlight', scheme.onHighlight, scheme.highlight, t.readable)
  contrast('onBubble/bubble', scheme.onBubble, scheme.bubble ?? selected, t.readable)
  contrast('accentHover/accent', scheme.accentHover, scheme.accent, t.hover)
  contrast('selected/surface', selected, scheme.surface, t.selected)
  contrast('divider/surface', scheme.divider, scheme.surface, t.divider)

  const dividerContrast = contrastOfLuminances(y(scheme.divider), y(scheme.surface))
  const outlineContrast = contrastOfLuminances(y(scheme.outline), y(scheme.surface))
  checks.push({
    scheme: id,
    pair: 'divider/outline',
    value: dividerContrast,
    bound: { max: outlineContrast },
    ok: dividerContrast <= outlineContrast + 1e-9,
  })

  const polarity = (name: 'ground' | 'background' | 'surface') => {
    const value = y(scheme[name])
    if (id === 'light') {
      const min = polarityBounds.light.min
      checks.push({ scheme: id, pair: `polarity/${name}`, value, bound: { min }, ok: value >= min })
    } else {
      const max = polarityBounds.dark[name]
      checks.push({ scheme: id, pair: `polarity/${name}`, value, bound: { max }, ok: value <= max })
    }
  }
  polarity('ground')
  polarity('background')
  polarity('surface')
  return checks
}

/** The pairs of a scheme that fail. */
export function failingPairs(
  id: SchemeId,
  scheme: ResolvedScheme,
  mode: ContrastMode,
): AppearancePairCheck[] {
  return appearancePairChecks(id, scheme, mode).filter((check) => !check.ok)
}
