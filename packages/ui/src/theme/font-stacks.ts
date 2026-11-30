/**
 * The only place that writes a `font-family` stack (plan 109, §A.7). An appearance names a font by
 * its id; ui turns the id into a stack of its own, so no text from outside ever reaches CSS.
 *
 * The first family of each stack is the one its `@fontsource-variable` package declares. apps/web
 * defines `--font-golos`, `--font-unbounded` and `--font-jetbrains` for the three families every
 * page loads; their stacks are the ones the platform has always used, byte for byte. Each `var()`
 * has its own fallback: a `var()` without one makes the whole declaration invalid when the
 * variable is missing.
 */
const sans = '"Segoe UI", "Helvetica Neue", Arial, sans-serif'
const serif = 'Georgia, "Times New Roman", serif'
const display = 'Verdana, sans-serif'
const mono = 'ui-monospace, Menlo, monospace'

export const FONT_STACKS = {
  golos: `var(--font-golos, "Golos Text"), ${sans}`,
  onest: `"Onest Variable", ${sans}`,
  inter: `"Inter Variable", ${sans}`,
  manrope: `"Manrope Variable", ${sans}`,
  rubik: `"Rubik Variable", ${sans}`,
  nunito: `"Nunito Variable", ${sans}`,
  commissioner: `"Commissioner Variable", ${sans}`,
  geologica: `"Geologica Variable", ${sans}`,
  montserrat: `"Montserrat Variable", ${sans}`,
  literata: `"Literata Variable", ${serif}`,
  lora: `"Lora Variable", ${serif}`,
  'source-serif-4': `"Source Serif 4 Variable", ${serif}`,
  unbounded: `var(--font-unbounded, "Unbounded"), ${display}`,
  comfortaa: `"Comfortaa Variable", ${display}`,
  'playfair-display': `"Playfair Display Variable", ${serif}`,
  'jetbrains-mono': `var(--font-jetbrains, "JetBrains Mono"), ${mono}`,
  'fira-code': `"Fira Code Variable", ${mono}`,
  'roboto-mono': `"Roboto Mono Variable", ${mono}`,
} as const satisfies Record<string, string>

export type FontStackId = keyof typeof FONT_STACKS

/** Fonts for running text. */
export const BODY_FONT_IDS = [
  'golos',
  'onest',
  'inter',
  'manrope',
  'rubik',
  'nunito',
  'commissioner',
  'geologica',
  'montserrat',
  'literata',
  'lora',
  'source-serif-4',
] as const satisfies readonly FontStackId[]

/** Fonts for headings: every text font plus the display ones. */
export const HEADING_FONT_IDS = [
  ...BODY_FONT_IDS,
  'unbounded',
  'comfortaa',
  'playfair-display',
] as const satisfies readonly FontStackId[]

/** Fonts for code. */
export const MONO_FONT_IDS = [
  'jetbrains-mono',
  'fira-code',
  'roboto-mono',
] as const satisfies readonly FontStackId[]

export type BodyFontStackId = (typeof BODY_FONT_IDS)[number]
export type HeadingFontStackId = (typeof HEADING_FONT_IDS)[number]
export type MonoFontStackId = (typeof MONO_FONT_IDS)[number]
