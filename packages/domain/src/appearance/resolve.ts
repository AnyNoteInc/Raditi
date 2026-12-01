import { BASE_ALPHAS, DEFAULT_SEEDS, MIX_SHARES, RADITI_BASE, type BaseScheme } from './base.ts'
import {
  contrastRatio,
  hexToOklch,
  mixSrgb,
  oklchToHex,
  overSrgb,
  rgbaOf,
  toHex,
  type Oklch,
  type Rgb,
} from './colour.ts'
import {
  awayFrom,
  ensureContrast,
  ensureLuminance,
  minContrast,
  pickOn,
  type ContrastDirection,
} from './contrast.ts'
import {
  contrastThresholds,
  failingPairs,
  polarityBounds,
  type ContrastMode,
  type ContrastThresholds,
} from './contrast-rules.ts'
import { motionFlashBound } from './flash.ts'
import type { MotionPresetId } from './ids.ts'
import { DEFAULT_FONTS, type BodyFontId, type HeadingFontId, type MonoFontId } from './fonts.ts'
import { appearancePresets } from './presets.ts'
import type {
  Adjustment,
  ResolvedAppearance,
  ResolvedBackground,
  ResolvedOverlay,
  ResolvedScheme,
  SchemeId,
  SchemePair,
} from './types.ts'
import {
  appearanceSpecSchema,
  type AdjustmentReason,
  type AppearanceBackground,
  type AppearanceOverlay,
  type AppearancePresetId,
  type AppearanceRoleId,
  type AppearanceRoleOverrides,
  type AppearanceScheme,
  type AppearanceSpec,
  type ColourValue,
} from './schema.ts'

// The resolver of the cabinet's look (docs/plan/109-appearance.md, §A.1, §A.9, Оф5): from a spec it
// builds every role of the light and the dark scheme with contrast by construction, and tells in
// `adjustments` each value of the client, a ready look or the agent it had to change. Pure and
// deterministic; it runs at the first paint, in tRPC, mcp, core and in the browser for a preview.

export type {
  Adjustment,
  ResolvedAppearance,
  ResolvedBackground,
  ResolvedOverlay,
  ResolvedScheme,
  SchemeId,
  SchemePair,
} from './types.ts'
export const schemeIds = ['light', 'dark'] as const satisfies readonly SchemeId[]

/** What the resolver knows of the client's uploaded pictures (`appearance_images`). */
export interface AppearanceImageFacts {
  swatches: readonly string[]
  average: string
}

export interface ResolveContext {
  /** The pictures of the owner of the look by id; an image background without one is solid. */
  images?: ReadonlyMap<string, AppearanceImageFacts>
}

// ---------------------------------------------------------------------------------------------
// The look with every value filled in
// ---------------------------------------------------------------------------------------------

/** A spec merged over its ready look, every value filled in. */
export interface AppearanceLook {
  preset: AppearancePresetId
  scheme: AppearanceScheme
  colors: {
    accent: string
    highlight: string
    neutral: string
    tint: number
    contrast: ContrastMode
  }
  roles: { light: AppearanceRoleOverrides; dark: AppearanceRoleOverrides }
  text: {
    body: BodyFontId
    heading: HeadingFontId
    mono: MonoFontId
    headingWeight: 500 | 600 | 700
    size: 'standard' | 'large' | 'larger'
  }
  shape: {
    corners: 'sharp' | 'soft' | 'standard' | 'round'
    buttons: 'pill' | 'rounded'
    borders: 'hairline' | 'strong' | 'none'
    shadows: 'none' | 'soft' | 'lifted'
    surfaces: 'solid' | 'tinted'
  }
  focus: { ring: 'accent' | 'contrast'; width: 2 | 3 }
  motion: { interface: 'standard' | 'calm' | 'reduced' }
  chat: {
    userBubble: 'soft' | 'accent' | 'outline' | 'filled'
    agentBubble: 'plain' | 'card'
    width: 'narrow' | 'standard' | 'wide'
    wallpaper: boolean
  }
  frame: { gap: 10 | 16 | 24 | 32 }
  /** null — the solid ground of today. */
  background: AppearanceBackground | null
}

/** The look «Радити»: what a spec `{ v: 1 }` means. */
export const APPEARANCE_DEFAULTS: Readonly<AppearanceLook> = Object.freeze({
  preset: 'raditi',
  scheme: 'device',
  colors: Object.freeze({
    accent: DEFAULT_SEEDS.accent,
    highlight: DEFAULT_SEEDS.highlight,
    neutral: DEFAULT_SEEDS.neutral,
    tint: DEFAULT_SEEDS.tint,
    contrast: DEFAULT_SEEDS.contrast,
  }),
  roles: Object.freeze({ light: Object.freeze({}), dark: Object.freeze({}) }),
  text: Object.freeze({ ...DEFAULT_FONTS, headingWeight: 600, size: 'standard' }),
  shape: Object.freeze({
    corners: 'standard',
    buttons: 'pill',
    borders: 'hairline',
    shadows: 'none',
    surfaces: 'solid',
  }),
  focus: Object.freeze({ ring: 'accent', width: 2 }),
  motion: Object.freeze({ interface: 'standard' }),
  chat: Object.freeze({
    userBubble: 'soft',
    agentBubble: 'plain',
    width: 'standard',
    wallpaper: false,
  }),
  frame: Object.freeze({ gap: 10 }),
  background: null,
}) as Readonly<AppearanceLook>

const defined = <T extends object>(value: T | undefined): Partial<T> =>
  value === undefined
    ? {}
    : (Object.fromEntries(
        Object.entries(value).filter(([, item]) => item !== undefined),
      ) as Partial<T>)

/** A spec over its ready look, with the defaults for the rest (§A.1, step 2). */
export function appearanceLookOf(spec: AppearanceSpec): AppearanceLook {
  const presetId = spec.preset ?? 'raditi'
  const fragment = appearancePresets[presetId].fragment
  const d = APPEARANCE_DEFAULTS
  return {
    preset: presetId,
    scheme: spec.scheme ?? fragment.scheme ?? d.scheme,
    colors: { ...d.colors, ...defined(fragment.colors), ...defined(spec.colors) },
    roles: {
      light: { ...defined(fragment.roles?.light), ...defined(spec.roles?.light) },
      dark: { ...defined(fragment.roles?.dark), ...defined(spec.roles?.dark) },
    },
    text: { ...d.text, ...defined(fragment.text), ...defined(spec.text) },
    shape: { ...d.shape, ...defined(fragment.shape), ...defined(spec.shape) },
    focus: { ...d.focus, ...defined(fragment.focus), ...defined(spec.focus) },
    motion: { ...d.motion, ...defined(fragment.motion), ...defined(spec.motion) },
    chat: { ...d.chat, ...defined(fragment.chat), ...defined(spec.chat) },
    frame: { ...d.frame, ...defined(fragment.frame), ...defined(spec.frame) },
    background: spec.background ?? fragment.background ?? null,
  }
}

const sameValues = (first: object, second: object) => {
  const a = first as Record<string, unknown>
  const b = second as Record<string, unknown>
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const key of keys) if (a[key] !== b[key]) return false
  return true
}

const isGroundBackground = (background: AppearanceBackground | null) =>
  background === null ||
  (background.kind === 'solid' &&
    (background.color === undefined ||
      (typeof background.color === 'object' &&
        'role' in background.color &&
        background.color.role === 'ground')))

const overridesAreBase = (id: SchemeId, overrides: AppearanceRoleOverrides) =>
  Object.entries(overrides).every(
    ([role, hex]) =>
      hex === undefined || (RADITI_BASE[id] as unknown as Record<string, unknown>)[role] === hex,
  )

/** Whether a look paints exactly as «Радити» (§A.9, step 1): its ready look aside. */
export function isDefaultLook(look: AppearanceLook): boolean {
  const d = APPEARANCE_DEFAULTS
  return (
    look.scheme === d.scheme &&
    sameValues(look.colors, d.colors) &&
    overridesAreBase('light', look.roles.light) &&
    overridesAreBase('dark', look.roles.dark) &&
    sameValues(look.text, d.text) &&
    sameValues(look.shape, d.shape) &&
    sameValues(look.focus, d.focus) &&
    sameValues(look.motion, d.motion) &&
    sameValues(look.chat, d.chat) &&
    sameValues(look.frame, d.frame) &&
    isGroundBackground(look.background)
  )
}

// ---------------------------------------------------------------------------------------------
// Adjustments
// ---------------------------------------------------------------------------------------------

class AdjustmentLog {
  readonly #entries = new Map<string, Adjustment>()

  /** One entry a value: the first value and reason, the last result. */
  note(adjustment: Adjustment): void {
    const key = `${adjustment.scheme ?? '-'}:${adjustment.role ?? '-'}`
    const known = this.#entries.get(key)
    if (known) known.to = adjustment.to
    else this.#entries.set(key, { ...adjustment })
  }

  /** A value moved and moved back is no adjustment. */
  list(): Adjustment[] {
    return [...this.#entries.values()]
      .filter((entry) => entry.from === null || entry.from !== entry.to)
      .map((entry) => ({ ...entry }))
  }
}

// ---------------------------------------------------------------------------------------------
// One scheme
// ---------------------------------------------------------------------------------------------

const WHITE = '#ffffff'
const BLACK = '#000000'

const NEUTRAL_ROLES = [
  'ground',
  'background',
  'surface',
  'divider',
  'outline',
  'text',
  'textMuted',
] as const
type NeutralRole = (typeof NEUTRAL_ROLES)[number]
/** The ceiling of the chroma of a neutral (§A.3): surfaces and lines 0.06, text 0.05. */
const NEUTRAL_CHROMA_CAP: Record<NeutralRole, number> = {
  ground: 0.06,
  background: 0.06,
  surface: 0.06,
  divider: 0.06,
  outline: 0.06,
  text: 0.05,
  textMuted: 0.05,
}

const wrapHue = (h: number) => ((h % 360) + 360) % 360

/**
 * A role of the base moved to a seed: its lightness stays, its hue turns by the turn of the seed
 * from the default one, its chroma scales by the chroma of the seed over the default one. The
 * default seed gives the base back exactly.
 */
function followSeed(
  baseHex: string,
  seed: Oklch,
  seedDefault: Oklch,
  scale: number,
  cap: number,
): string {
  const base = hexToOklch(baseHex)
  const ratio = seedDefault.C > 1e-6 ? seed.C / seedDefault.C : 0
  const C = Math.min(cap, base.C * ratio * scale)
  const h = seed.C < 1e-4 ? base.h : wrapHue(base.h + (seed.h - seedDefault.h))
  return oklchToHex({ L: base.L, C, h })
}

const NEUTRAL_DEFAULT = hexToOklch(DEFAULT_SEEDS.neutral)
const ACCENT_DEFAULT = hexToOklch(DEFAULT_SEEDS.accent)

/** The neutral ladder of a scheme from the seed «Оттенок фона» and «Насыщенность оттенка». */
function neutralsOf(base: BaseScheme, look: AppearanceLook): Record<NeutralRole, string> {
  const { neutral, tint } = look.colors
  const ladder = {} as Record<NeutralRole, string>
  const same = neutral === DEFAULT_SEEDS.neutral && tint === DEFAULT_SEEDS.tint
  const seed = hexToOklch(neutral)
  for (const role of NEUTRAL_ROLES)
    ladder[role] = same
      ? base[role]
      : followSeed(base[role], seed, NEUTRAL_DEFAULT, tint, NEUTRAL_CHROMA_CAP[role])
  return ladder
}

/** «Ссылки и выделенный текст» of a scheme from the seed «Акцент» (§A.3). */
function accentTextOf(base: BaseScheme, accent: string): string {
  if (accent === DEFAULT_SEEDS.accent) return base.accentText
  return followSeed(base.accentText, hexToOklch(accent), ACCENT_DEFAULT, 1, 0.4)
}

interface Slot {
  hex: string
  /** Set by the spec, its ready look or the agent: a change of it is an adjustment. */
  user: boolean
}

type ColourRole = Exclude<AppearanceRoleId, 'bubble'>

interface SchemeState {
  roles: Record<ColourRole, Slot>
  /** An override of «Ваши сообщения»; null — the bubble follows `chat.userBubble`. */
  bubble: Slot | null
  success: string
  error: string
  warning: string
  dots: { ok: string; waiting: string; broken: string; off: string }
  selectedOpacity: number
  onAccent: string
  accentHover: string
  onHighlight: string
}

interface SchemeInput {
  id: SchemeId
  look: AppearanceLook
  /** The dark neutral of the look: the first choice of a label on a light fill. */
  ink: string
  /** The roles the spec overrides in this scheme, after a fallback dropped some. */
  overrides: AppearanceRoleOverrides
  /** Whether the seeds of the look apply (false — the last fallback, the base of «Радити»). */
  seeded: boolean
  log: AdjustmentLog
}

function initialState(input: SchemeInput): SchemeState {
  const { id, look, overrides, seeded } = input
  const base = RADITI_BASE[id]
  const neutrals = seeded ? neutralsOf(base, look) : neutralsOf(base, APPEARANCE_DEFAULTS)
  const accentSeed = seeded ? look.colors.accent : DEFAULT_SEEDS.accent
  const highlightSeed = seeded ? look.colors.highlight : DEFAULT_SEEDS.highlight
  const slot = (role: ColourRole, derived: string, seed = false): Slot => {
    const override = overrides[role]
    if (override !== undefined) return { hex: override, user: true }
    return { hex: derived, user: seed }
  }
  const accent = slot('accent', accentSeed, seeded && accentSeed !== DEFAULT_SEEDS.accent)
  const accentText = slot('accentText', accentTextOf(base, accent.hex))
  const text = slot('text', neutrals.text)
  const roles: Record<ColourRole, Slot> = {
    ground: slot('ground', neutrals.ground),
    background: slot('background', neutrals.background),
    surface: slot('surface', neutrals.surface),
    text,
    textMuted: slot('textMuted', neutrals.textMuted),
    divider: slot('divider', neutrals.divider),
    outline: slot('outline', neutrals.outline),
    accent,
    accentText,
    highlight: slot(
      'highlight',
      highlightSeed,
      seeded && highlightSeed !== DEFAULT_SEEDS.highlight,
    ),
    focus: slot('focus', look.focus.ring === 'contrast' ? text.hex : accentText.hex),
  }
  // «Карточки с оттенком»: a choice of the client, not a correction.
  if (look.shape.surfaces === 'tinted')
    roles.surface = {
      ...roles.surface,
      hex: mixSrgb(roles.accent.hex, MIX_SHARES.tintedSurface, roles.surface.hex),
    }
  const bubble = overrides.bubble === undefined ? null : { hex: overrides.bubble, user: true }
  return {
    roles,
    bubble,
    success: base.success,
    error: base.error,
    warning: base.warning,
    dots: { ...base.dots },
    selectedOpacity: base.opacity.selected,
    onAccent: base.onAccent,
    accentHover: base.accentHover,
    onHighlight: base.onHighlight,
  }
}

/** The colour of `action.selected` over `surface` in a state. */
const selectedOver = (state: SchemeState, opacity = state.selectedOpacity): Rgb =>
  overSrgb(state.roles.text.hex, opacity, state.roles.surface.hex)

/**
 * The lowest opacity of `action.selected` in [from, 0.2] that stands out from `surface`: `from`
 * itself, or the first step of 0.005 above it — a fixed grid, so the answer does not depend on
 * where the search began.
 */
function selectedOpacityFor(state: SchemeState, threshold: number, from: number): number {
  const passes = (opacity: number) =>
    contrastRatio(selectedOver(state, opacity), state.roles.surface.hex) >= threshold + 0.005
  if (passes(from)) return from
  for (let step = Math.floor(from / 0.005) + 1; step <= 40; step += 1) {
    const opacity = Math.round(step * 5) / 1000
    if (passes(opacity)) return opacity
  }
  return 0.2
}

function constrainScheme(input: SchemeInput, state: SchemeState): void {
  const { id, look, ink, log } = input
  const t: ContrastThresholds = contrastThresholds[look.colors.contrast]
  const dir: ContrastDirection = id === 'light' ? 'darker' : 'lighter'
  const roles = state.roles
  const set = (role: ColourRole, hex: string, why: AdjustmentReason) => {
    const slot = roles[role]
    if (slot.hex === hex) return
    if (slot.user) log.note({ scheme: id, role, from: slot.hex, to: hex, why })
    roles[role] = { hex, user: slot.user }
  }
  const grounds = () => [roles.background.hex, roles.surface.hex, roles.ground.hex]

  // 1. The polarity of the surfaces.
  for (const role of ['ground', 'background', 'surface'] as const) {
    const bound =
      id === 'light' ? { min: polarityBounds.light.min } : { max: polarityBounds.dark[role] }
    set(role, ensureLuminance(roles[role].hex, bound).hex, 'polarity')
  }

  // 2. The text: the floor for the client's own, 7 for a derived one when it can.
  const fixText = (backgrounds: readonly (string | Rgb)[]) => {
    const aim = roles.text.user ? t.text : t.textTarget
    let result = ensureContrast(roles.text.hex, backgrounds, aim, dir)
    if (!result.ok && aim > t.text)
      result = ensureContrast(roles.text.hex, backgrounds, t.text, dir)
    set('text', result.hex, 'text_contrast')
  }
  fixText(grounds())

  // 3. `action.selected` over `surface`: told from the surface, and the text readable on it.
  const textOnSelected = (opacity = state.selectedOpacity) =>
    contrastRatio(roles.text.hex, selectedOver(state, opacity)) >= t.text
  const base = RADITI_BASE[id].opacity.selected
  const distinct = (opacity: number) =>
    contrastRatio(selectedOver(state, opacity), roles.surface.hex) >= t.selected
  // The opacity for the text as it is: the base one when it serves; the lowest that tells the
  // row from the card when the text needs room; otherwise the lowest above the base.
  const settle = () => {
    if (distinct(base) && textOnSelected(base)) state.selectedOpacity = base
    else if (distinct(base)) state.selectedOpacity = selectedOpacityFor(state, t.selected, 0.02)
    else state.selectedOpacity = selectedOpacityFor(state, t.selected, base)
  }
  settle()
  // The row follows the text: a few turns until both settle.
  for (let turn = 0; turn < 3 && !textOnSelected(); turn += 1) {
    fixText([...grounds(), selectedOver(state)])
    settle()
  }

  // 4. Muted text and links.
  set(
    'textMuted',
    ensureContrast(roles.textMuted.hex, grounds(), t.readable, dir).hex,
    'text_contrast',
  )
  set(
    'accentText',
    ensureContrast(roles.accentText.hex, grounds(), t.readable, dir).hex,
    'text_contrast',
  )

  // 5. Statuses: their hue is fixed (Оф7), only the lightness moves.
  const plain = [roles.background.hex, roles.surface.hex]
  for (const status of ['success', 'error', 'warning'] as const)
    state[status] = ensureContrast(state[status], plain, t.readable, dir).hex
  for (const dot of ['ok', 'waiting', 'broken', 'off'] as const)
    state.dots[dot] = ensureContrast(state.dots[dot], plain, t.dots, dir).hex

  const labels = [ink, WHITE, BLACK]
  const readable = t.readable
  // 6. The highlight under its label first: the hover of the button mixes it in.
  const highlightLabel = pickOn([roles.highlight.hex], labels, readable)
  if (!highlightLabel.ok) {
    const fill = ensureContrast(
      roles.highlight.hex,
      [highlightLabel.hex],
      readable,
      awayFrom(highlightLabel.hex),
    )
    set('highlight', fill.hex, 'on_colour')
  }
  state.onHighlight = pickOn([roles.highlight.hex], labels, readable).hex

  // 7. The fill of the main button, its label and its hover.
  let hover = mixSrgb(roles.accent.hex, MIX_SHARES.accentHover, roles.highlight.hex)
  let onAccent = labels.find((label) => minContrast(label, [roles.accent.hex, hover]) >= readable)
  if (onAccent === undefined) {
    const passing = labels.filter((label) => contrastRatio(label, roles.accent.hex) >= readable)
    const pool = passing.length > 0 ? passing : labels
    onAccent = pool.reduce((best, label) =>
      contrastRatio(label, roles.accent.hex) > contrastRatio(best, roles.accent.hex) ? label : best,
    )
    if (contrastRatio(onAccent, roles.accent.hex) < readable) {
      const fill = ensureContrast(roles.accent.hex, [onAccent], readable, awayFrom(onAccent))
      set('accent', fill.hex, 'on_colour')
      hover = mixSrgb(roles.accent.hex, MIX_SHARES.accentHover, roles.highlight.hex)
    }
  }
  state.onAccent = onAccent
  state.accentHover = hoverFor(hover, roles.accent.hex, onAccent, readable, t.hover)

  // 8. Outlines of fields and buttons (1.4.11).
  set('outline', ensureContrast(roles.outline.hex, plain, t.nonText, dir).hex, 'outline_contrast')

  // 9. The focus ring: its own lightness, otherwise the text or the links.
  if (roles.focus.user) {
    const ring = ensureContrast(roles.focus.hex, grounds(), t.nonText, dir)
    const hex = ring.ok
      ? ring.hex
      : pickOn(grounds(), [roles.text.hex, roles.accentText.hex], t.nonText).hex
    set('focus', hex, 'outline_contrast')
  } else
    roles.focus = {
      hex: look.focus.ring === 'contrast' ? roles.text.hex : roles.accentText.hex,
      user: false,
    }

  // 10. Lines: seen on a card, never stronger than an outline.
  set(
    'divider',
    ensureContrast(roles.divider.hex, [roles.surface.hex], t.divider, dir).hex,
    'distinct',
  )
  if (
    contrastRatio(roles.divider.hex, roles.surface.hex) >
    contrastRatio(roles.outline.hex, roles.surface.hex)
  )
    set('divider', roles.outline.hex, 'distinct')

  // 11. «Ваши сообщения» on its own colour: a label is chosen, then its lightness.
  if (state.bubble?.user) {
    const choice = pickOn([state.bubble.hex], [roles.text.hex, ink, WHITE, BLACK], readable)
    if (!choice.ok) {
      const fill = ensureContrast(state.bubble.hex, [choice.hex], readable, awayFrom(choice.hex))
      log.note({
        scheme: id,
        role: 'bubble',
        from: state.bubble.hex,
        to: fill.hex,
        why: 'on_colour',
      })
      state.bubble = { hex: fill.hex, user: true }
    }
  }
}

/**
 * `accentHover` (§A.9): readable under the label of the button and told from the fill at rest —
 * moved away from the label first, towards it when the far side has no room.
 */
function hoverFor(
  start: string,
  accent: string,
  label: string,
  readable: number,
  distinctFrom: number,
): string {
  const away = awayFrom(label)
  const readableHover = ensureContrast(start, [label], readable, away).hex
  const told = ensureContrast(readableHover, [accent], distinctFrom, away)
  if (told.ok && minContrast(told.hex, [label]) >= readable) return told.hex
  const toward: ContrastDirection = away === 'darker' ? 'lighter' : 'darker'
  const other = ensureContrast(start, [accent], distinctFrom, toward)
  if (other.ok && minContrast(other.hex, [label]) >= readable) return other.hex
  return told.hex
}

/** The scheme of a state: the derived roles of §A.5 from the constrained ones. */
function schemeOf(input: SchemeInput, state: SchemeState): ResolvedScheme {
  const { id, look, ink } = input
  const base = RADITI_BASE[id]
  const t = contrastThresholds[look.colors.contrast]
  const r = state.roles
  const text = r.text.hex
  const labels = [ink, WHITE, BLACK]
  const preferredOn = id === 'light' ? WHITE : ink
  const onOf = (fill: string) => pickOn([fill], [preferredOn, ...labels], t.readable).hex
  const accentSoft = mixSrgb(r.accent.hex, MIX_SHARES.accentSoft, r.background.hex)
  const markerSoft = mixSrgb(r.highlight.hex, MIX_SHARES.markerSoft, r.background.hex)
  const onAccentText = onOf(r.accentText.hex)

  let bubble: string | null = null
  let onBubble = text
  let bubbleBorder: string | null = null
  const style = look.chat.userBubble
  if (state.bubble) {
    bubble = state.bubble.hex
    onBubble = pickOn([bubble], [text, ink, WHITE, BLACK], t.readable).hex
    if (style === 'outline') bubbleBorder = r.outline.hex
  } else if (style === 'accent') {
    bubble = accentSoft
    const choice = pickOn([accentSoft], [text, ink, WHITE, BLACK], t.readable)
    if (!choice.ok)
      bubble = ensureContrast(accentSoft, [choice.hex], t.readable, awayFrom(choice.hex)).hex
    onBubble = pickOn([bubble], [text, ink, WHITE, BLACK], t.readable).hex
  } else if (style === 'outline') {
    bubble = r.surface.hex
    bubbleBorder = r.outline.hex
  } else if (style === 'filled') {
    bubble = r.accent.hex
    onBubble = state.onAccent
  }

  const o = base.opacity
  const alpha = (opacity: number) => rgbaOf(text, opacity)
  const shadowInk = id === 'light' ? text : ink
  return {
    ground: r.ground.hex,
    background: r.background.hex,
    surface: r.surface.hex,
    plate: r.surface.hex,
    text,
    textMuted: r.textMuted.hex,
    textDisabled: rgbaOf(text, BASE_ALPHAS.textDisabled),
    divider: r.divider.hex,
    outline: r.outline.hex,
    accent: r.accent.hex,
    onAccent: state.onAccent,
    accentHover: state.accentHover,
    accentText: r.accentText.hex,
    onAccentText,
    accentSoft,
    highlight: r.highlight.hex,
    onHighlight: state.onHighlight,
    markerSoft,
    focus: r.focus.hex,
    bubble,
    onBubble,
    bubbleBorder,
    success: state.success,
    onSuccess: onOf(state.success),
    error: state.error,
    onError: onOf(state.error),
    warning: state.warning,
    onWarning: onOf(state.warning),
    info: r.accentText.hex,
    onInfo: onAccentText,
    dots: { ...state.dots },
    action: {
      active: o.active === null ? text : alpha(o.active),
      hover: alpha(o.hover),
      selected: alpha(state.selectedOpacity),
      disabled: alpha(o.disabled),
      disabledBackground: alpha(o.disabledBackground),
      focus: alpha(o.focus),
      hoverOpacity: o.hover,
      selectedOpacity: state.selectedOpacity,
      disabledOpacity: o.disabledOpacity,
      focusOpacity: o.focus,
      activatedOpacity: o.activatedOpacity,
    },
    shadowSoft: rgbaOf(shadowInk, BASE_ALPHAS.shadowSoft),
    shadowStrong: rgbaOf(shadowInk, BASE_ALPHAS.shadowStrong),
  }
}

const ROUNDS = 3

/**
 * One scheme with every pair of §A.9 passing: up to three rounds of the constraints, checked on
 * the hex; then the values of the spec in failing pairs fall back to the derived ones, and at last
 * the scheme falls back to the base of «Радити» — each such step a `fallback` adjustment.
 */
function resolveScheme(
  id: SchemeId,
  look: AppearanceLook,
  ink: string,
  log: AdjustmentLog,
): ResolvedScheme {
  const mode = look.colors.contrast
  const attempt = (
    overrides: AppearanceRoleOverrides,
    seeded: boolean,
    attemptLog: AdjustmentLog,
  ) => {
    const input: SchemeInput = { id, look, ink, overrides, seeded, log: attemptLog }
    const state = initialState(input)
    let scheme = schemeOf(input, state)
    for (let round = 0; round < ROUNDS; round += 1) {
      constrainScheme(input, state)
      scheme = schemeOf(input, state)
      if (failingPairs(id, scheme, mode).length === 0) return { scheme, failing: [], state }
    }
    return { scheme, failing: failingPairs(id, scheme, mode), state }
  }

  const overrides = look.roles[id]
  const first = attempt(overrides, true, log)
  if (first.failing.length === 0) return first.scheme

  // The values of the spec that take part in a failing pair go back to the derived ones.
  const involved = new Set(first.failing.flatMap((check) => check.pair.split('/')))
  const kept: AppearanceRoleOverrides = {}
  for (const [role, hex] of Object.entries(overrides) as [AppearanceRoleId, string | undefined][]) {
    if (hex === undefined) continue
    if (involved.has(role)) log.note({ scheme: id, role, from: hex, to: null, why: 'fallback' })
    else kept[role] = hex
  }
  const secondLog = new AdjustmentLog()
  const second = attempt(kept, true, secondLog)
  if (second.failing.length === 0) {
    for (const entry of secondLog.list()) log.note(entry)
    finishFallback(log, id, overrides, second.scheme)
    return second.scheme
  }

  // The last step: the base of «Радити» for this scheme.
  for (const [role, hex] of Object.entries(kept) as [AppearanceRoleId, string | undefined][])
    if (hex !== undefined) log.note({ scheme: id, role, from: hex, to: null, why: 'fallback' })
  log.note({ scheme: id, role: null, from: null, to: null, why: 'fallback' })
  const last = attempt({}, false, new AdjustmentLog())
  finishFallback(log, id, overrides, last.scheme)
  return last.scheme
}

/** The `to` of a fallback entry: the value the role ended with. */
function finishFallback(
  log: AdjustmentLog,
  id: SchemeId,
  overrides: AppearanceRoleOverrides,
  scheme: ResolvedScheme,
): void {
  for (const [role, hex] of Object.entries(overrides) as [AppearanceRoleId, string | undefined][]) {
    if (hex === undefined) continue
    const now = role === 'bubble' ? scheme.bubble : scheme[role]
    log.note({ scheme: id, role, from: hex, to: now, why: 'fallback' })
  }
}

// ---------------------------------------------------------------------------------------------
// The background
// ---------------------------------------------------------------------------------------------

const roleColour = (scheme: ResolvedScheme, role: ColourValue & { role: string }): string => {
  switch (role.role) {
    case 'ground':
      return scheme.ground
    case 'background':
      return scheme.background
    case 'surface':
      return scheme.surface
    case 'text':
      return scheme.text
    case 'accent':
      return scheme.accent
    case 'accentText':
      return scheme.accentText
    case 'highlight':
      return scheme.highlight
    case 'accentSoft':
      return scheme.accentSoft
    case 'markerSoft':
      return scheme.markerSoft
    default:
      return scheme.ground
  }
}

function colourPair(value: ColourValue, schemes: SchemePair<ResolvedScheme>): SchemePair<string> {
  if (typeof value === 'string') return { light: value, dark: value }
  if ('role' in value)
    return { light: roleColour(schemes.light, value), dark: roleColour(schemes.dark, value) }
  return { light: value.light, dark: value.dark }
}

const listPair = (
  values: readonly ColourValue[],
  schemes: SchemePair<ResolvedScheme>,
): SchemePair<string[]> => {
  const pairs = values.map((value) => colourPair(value, schemes))
  return { light: pairs.map((item) => item.light), dark: pairs.map((item) => item.dark) }
}

function overlayOf(
  overlay: AppearanceOverlay | undefined,
  schemes: SchemePair<ResolvedScheme>,
  dim = 0,
): ResolvedOverlay {
  return {
    dim: overlay?.dim ?? dim,
    vignette: overlay?.vignette ?? 0,
    grain: overlay?.grain ?? 0,
    tint: overlay?.tint === undefined ? null : colourPair(overlay.tint, schemes),
    tintStrength: overlay?.tintStrength ?? 0,
  }
}

const GROUND: ColourValue = { role: 'ground' }

function backgroundOf(
  background: AppearanceBackground | null,
  schemes: SchemePair<ResolvedScheme>,
  log: AdjustmentLog,
  context: ResolveContext,
): ResolvedBackground {
  const solid = (): ResolvedBackground => ({ kind: 'solid', color: colourPair(GROUND, schemes) })
  if (background === null) return solid()
  switch (background.kind) {
    case 'solid':
      return { kind: 'solid', color: colourPair(background.color ?? GROUND, schemes) }
    case 'gradient':
      return {
        kind: 'gradient',
        type: background.type,
        angle: background.angle ?? 160,
        center: background.center ?? 'center',
        stops: listPair(background.stops ?? [GROUND, { role: 'accentSoft' }], schemes),
        drift: background.drift ?? 'off',
        overlay: overlayOf(background.overlay, schemes),
      }
    case 'pattern':
      return {
        kind: 'pattern',
        pattern: background.pattern,
        ink: colourPair(background.ink ?? { role: 'text' }, schemes),
        base: colourPair(background.base ?? GROUND, schemes),
        scale: background.scale ?? 24,
        weight: background.weight ?? 1,
        strength: background.strength ?? 0.08,
        angle: background.angle ?? 0,
        overlay: overlayOf(background.overlay, schemes),
      }
    case 'image': {
      const image = context.images?.get(background.imageId)
      if (!image || !/^#[0-9a-f]{6}$/.test(image.average)) {
        log.note({
          scheme: null,
          role: 'background',
          from: 'image',
          to: 'solid',
          why: 'image_gone',
        })
        return solid()
      }
      return {
        kind: 'image',
        imageId: background.imageId,
        average: image.average,
        fit: background.fit ?? 'cover',
        focusX: background.focusX ?? 50,
        focusY: background.focusY ?? 50,
        blur: background.blur ?? 0,
        grayscale: background.grayscale ?? false,
        overlay: overlayOf(background.overlay, schemes),
      }
    }
    case 'motion': {
      const colors = listPair(
        background.colors ?? [{ role: 'background' }, { role: 'accent' }, { role: 'highlight' }],
        schemes,
      )
      const asked = { speed: background.speed ?? 0.5, intensity: background.intensity ?? 0.6 }
      // One speed for both schemes: the stricter bound of the two.
      const bounds = schemeIds.map((id) =>
        motionFlashBound({ preset: background.preset, colors: colors[id], ...asked }),
      )
      const speed = Math.min(...bounds.map((bound) => bound.speed))
      const intensity = Math.min(...bounds.map((bound) => bound.intensity))
      if (speed !== asked.speed)
        log.note({
          scheme: null,
          role: 'background.speed',
          from: String(asked.speed),
          to: String(speed),
          why: 'motion_flash',
        })
      if (intensity !== asked.intensity)
        log.note({
          scheme: null,
          role: 'background.intensity',
          from: String(asked.intensity),
          to: String(intensity),
          why: 'motion_flash',
        })
      return {
        kind: 'motion',
        preset: background.preset,
        colors,
        speed,
        intensity,
        scale: background.scale ?? 1,
        cursor: background.preset === 'aurora' && (background.cursor ?? false),
        overlay: overlayOf(background.overlay, schemes),
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The text over the background (plan 109, §J, Оф33)
// ---------------------------------------------------------------------------------------------

/** The strongest dim the resolver sets for the text to read; the field of the client stops at 0,7. */
export const READABLE_DIM_MAX = 0.95
const DIM_STEP = 0.05
/** The vignette's share at a corner: `transparent 55%` to the text colour at 140% (§B.2). */
const VIGNETTE_CORNER = (100 - 55) / (140 - 55)
const HEX = /^#[0-9a-f]{6}$/

/** The colours a background shows at its extremes in one scheme, before its overlays. */
function backdropColours(
  background: ResolvedBackground,
  id: SchemeId,
  context: ResolveContext,
): string[] {
  switch (background.kind) {
    case 'solid':
      return []
    case 'gradient':
      return background.stops[id]
    case 'pattern':
      return [
        background.base[id],
        toHex(overSrgb(background.ink[id], background.strength, background.base[id])),
      ]
    case 'image': {
      const swatches = context.images?.get(background.imageId)?.swatches ?? []
      return [background.average, ...swatches.filter((colour) => HEX.test(colour))]
    }
    case 'motion':
      return motionExtremes(background.preset, background.colors[id], background.intensity)
  }
}

/**
 * The farthest a living field moves from its first colour, as the renderers of `@repo/ui` and the
 * still poster in their place (`poster.ts`) mix it: «Сияние» — a ribbon of the second colour at
 * 0,7k and a glow of the third at 0,52k, a poster of spots at 0,45 + 0,4k; «Волны» — four
 * bands, each at (0,16 + 0,06i)k over the last; «Пятна» — spots at 0,35 + 0,5k; «Снегопад» — a
 * glow of the second at 0,25k (its flakes, of at most 5 px, are left out like in the bound of
 * flashes).
 */
function motionExtremes(
  preset: MotionPresetId,
  colors: readonly string[],
  intensity: number,
): string[] {
  const k = Math.min(1, Math.max(0.2, intensity))
  const [first = '#000000', second = first, third = second] = colors
  const toward = (to: string, share: number, from = first) => toHex(overSrgb(to, share, from))
  switch (preset) {
    case 'aurora': {
      const ribbon = toward(second, 0.7 * k)
      // The still poster (`poster.ts`): spots of the second at 0,45 + 0,4k over one of the third.
      const spot = 0.45 + 0.4 * k
      const under = toward(third, 0.8 * spot)
      return [
        first,
        ribbon,
        toward(third, 0.52 * k),
        toward(third, 0.52 * k, ribbon),
        toward(second, spot),
        under,
        toward(second, spot, under),
      ]
    }
    case 'waves': {
      const kept = [0, 1, 2, 3].reduce((left, band) => left * (1 - (0.16 + 0.06 * band) * k), 1)
      // The poster stays within it: the second at 0,3k, the third at 0,45k.
      return [first, toward(second, 1 - kept), toward(third, 1 - kept), toward(third, 0.45 * k)]
    }
    case 'drift': {
      const share = 0.35 + 0.5 * k
      return [first, toward(second, share), toward(third, share)]
    }
    case 'snow':
      return [first, toward(second, 0.25 * k)]
  }
}

/**
 * The text of the content card stands on the background now (Оф32): the dim of its overlay — a
 * layer of the scheme's `background` — is raised to the least step at which `text`, `textMuted`
 * and `accentText` keep the thresholds of the contrast mode over every colour the background shows,
 * after its tint and with the vignette at a corner. A background no dim can make readable keeps the
 * strongest one and loses its vignette.
 */
function readableBackground(
  background: ResolvedBackground,
  schemes: SchemePair<ResolvedScheme>,
  mode: ContrastMode,
  pinned: AppearanceLook['scheme'],
  log: AdjustmentLog,
  context: ResolveContext,
): ResolvedBackground {
  if (background.kind === 'solid') return background
  // A look that keeps one scheme never shows the other (Оф6): only what can be on screen counts.
  const shownSchemes = pinned === 'light' || pinned === 'dark' ? [pinned] : schemeIds
  const t = contrastThresholds[mode]
  const overlay = background.overlay
  const readable = (scheme: ResolvedScheme, under: string, dim: number, vignette: number) => {
    const dimmed = overSrgb(scheme.background, dim, under)
    const shown =
      vignette > 0 ? overSrgb(scheme.text, vignette * VIGNETTE_CORNER, toHex(dimmed)) : dimmed
    return (
      contrastRatio(scheme.text, shown) >= t.text &&
      contrastRatio(scheme.textMuted, shown) >= t.readable &&
      contrastRatio(scheme.accentText, shown) >= t.readable
    )
  }
  const fits = (dim: number, vignette: number) =>
    shownSchemes.every((id) => {
      const scheme = schemes[id]
      const tint = overlay.tint?.[id]
      return backdropColours(background, id, context).every((raw) => {
        const under =
          tint && overlay.tintStrength > 0 ? toHex(overSrgb(tint, overlay.tintStrength, raw)) : raw
        return readable(scheme, under, dim, vignette)
      })
    })
  const steps = (from: number) => Math.round(from / DIM_STEP)
  let vignette = overlay.vignette
  let dim = overlay.dim
  for (let step = steps(dim); ; step += 1) {
    dim = Math.min(READABLE_DIM_MAX, step * DIM_STEP)
    if (fits(dim, vignette) || dim >= READABLE_DIM_MAX) break
  }
  if (!fits(dim, vignette) && vignette > 0) {
    vignette = 0
    for (let step = steps(overlay.dim); ; step += 1) {
      dim = Math.min(READABLE_DIM_MAX, step * DIM_STEP)
      if (fits(dim, 0) || dim >= READABLE_DIM_MAX) break
    }
  }
  dim = Number(dim.toFixed(2))
  if (dim === overlay.dim && vignette === overlay.vignette) return background
  log.note({
    scheme: null,
    role: 'background.dim',
    from: String(overlay.dim),
    to: String(dim),
    why: 'backdrop_contrast',
  })
  return { ...background, overlay: { ...overlay, dim, vignette } }
}

// ---------------------------------------------------------------------------------------------
// The whole look
// ---------------------------------------------------------------------------------------------

const textScales = { standard: 1, large: 1.125, larger: 1.25 } as const
const radiusScales = { sharp: 0.4, soft: 0.7, standard: 1, round: 1.3 } as const
const motionScales = { standard: 1, calm: 1.5, reduced: 0 } as const
const chatWidths = { narrow: 680, standard: 780, wide: 960 } as const

/** «Без границ» needs cards told from the ground by themselves (§A.6). */
export const BORDERLESS_MIN_CONTRAST = 1.25

/** The resolution of a look with every value filled in, without the shortcut of the defaults. */
export function resolveLook(
  look: AppearanceLook,
  context: ResolveContext = {},
): ResolvedAppearance {
  const log = new AdjustmentLog()
  const ink = neutralsOf(RADITI_BASE.light, look).text
  const light = resolveScheme('light', look, ink, log)
  const dark = resolveScheme('dark', look, ink, log)
  const schemes = { light, dark }

  let borders = look.shape.borders
  if (look.colors.contrast === 'high') borders = 'strong'
  else if (
    borders === 'none' &&
    schemeIds.some(
      (id) => contrastRatio(schemes[id].surface, schemes[id].ground) < BORDERLESS_MIN_CONTRAST,
    )
  )
    borders = 'hairline'
  if (look.shape.borders === 'none' && borders !== 'none')
    log.note({ scheme: null, role: 'shape.borders', from: 'none', to: borders, why: 'borders' })

  const background = readableBackground(
    backgroundOf(look.background, schemes, log, context),
    schemes,
    look.colors.contrast,
    look.scheme,
    log,
    context,
  )
  return {
    v: 1,
    isDefault: false,
    scheme: look.scheme,
    light,
    dark,
    text: {
      body: look.text.body,
      heading: look.text.heading,
      mono: look.text.mono,
      headingWeight: look.text.headingWeight,
      scale: textScales[look.text.size],
    },
    shape: {
      radiusScale: radiusScales[look.shape.corners],
      buttons: look.shape.buttons,
      borders,
      shadows: look.shape.shadows,
      surfaces: look.shape.surfaces,
    },
    focus: { ring: look.focus.ring, width: look.focus.width },
    motion: { interface: look.motion.interface, scale: motionScales[look.motion.interface] },
    chat: {
      userBubble: look.chat.userBubble,
      agentBubble: look.chat.wallpaper ? 'card' : look.chat.agentBubble,
      width: chatWidths[look.chat.width],
      wallpaper: look.chat.wallpaper,
    },
    frame: { gap: look.frame.gap },
    background,
    adjustments: log.list(),
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) deepFreeze(item)
    Object.freeze(value)
  }
  return value
}

/** The look «Радити» resolved: today's cabinet, `isDefault: true`, no adjustments. */
export const RADITI_RESOLVED: ResolvedAppearance = deepFreeze({
  ...resolveLook(APPEARANCE_DEFAULTS),
  isDefault: true,
})

/**
 * The look of a stored spec (§A.9). Never throws: a spec that is not one gives «Радити» with the
 * adjustment `invalid`; a spec equal to the defaults gives RADITI_RESOLVED itself.
 */
export function resolveAppearance(
  input: unknown,
  context: ResolveContext = {},
): ResolvedAppearance {
  const parsed = appearanceSpecSchema.safeParse(input)
  if (!parsed.success)
    return {
      ...RADITI_RESOLVED,
      adjustments: [{ scheme: null, role: null, from: null, to: null, why: 'invalid' }],
    }
  const look = appearanceLookOf(parsed.data)
  if (isDefaultLook(look)) return RADITI_RESOLVED
  return resolveLook(look, context)
}
