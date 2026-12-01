// The fonts of the look of the cabinet (docs/plan/109-appearance.md, §A.7, Оф14): only
// `@fontsource-variable/*` packages with a cyrillic subset, built into the web app. Here are the ids
// and the names the client reads; the `font-family` stacks are constants of `@repo/ui`
// (`font-stacks.ts`), and nothing else ever writes one.

/** Fonts of the text; every one may also set the headings. */
export const bodyFontIds = [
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
] as const
export type BodyFontId = (typeof bodyFontIds)[number]

/** Fonts of the headings: the text fonts and three display faces. */
export const headingFontIds = [
  ...bodyFontIds,
  'unbounded',
  'comfortaa',
  'playfair-display',
] as const
export type HeadingFontId = (typeof headingFontIds)[number]

/** Fonts of code. */
export const monoFontIds = ['jetbrains-mono', 'fira-code', 'roboto-mono'] as const
export type MonoFontId = (typeof monoFontIds)[number]

export type AppearanceFontId = HeadingFontId | MonoFontId

/** How a font looks: without serifs, with serifs, a display face, or monospaced. */
export type AppearanceFontKind = 'sans' | 'serif' | 'display' | 'mono'

export interface AppearanceFont {
  id: AppearanceFontId
  /** The name of the family, as the client sees it in the list. */
  name: string
  kind: AppearanceFontKind
}

export const appearanceFonts: Readonly<Record<AppearanceFontId, AppearanceFont>> = Object.freeze({
  golos: { id: 'golos', name: 'Golos Text', kind: 'sans' },
  onest: { id: 'onest', name: 'Onest', kind: 'sans' },
  inter: { id: 'inter', name: 'Inter', kind: 'sans' },
  manrope: { id: 'manrope', name: 'Manrope', kind: 'sans' },
  rubik: { id: 'rubik', name: 'Rubik', kind: 'sans' },
  nunito: { id: 'nunito', name: 'Nunito', kind: 'sans' },
  commissioner: { id: 'commissioner', name: 'Commissioner', kind: 'sans' },
  geologica: { id: 'geologica', name: 'Geologica', kind: 'sans' },
  montserrat: { id: 'montserrat', name: 'Montserrat', kind: 'sans' },
  literata: { id: 'literata', name: 'Literata', kind: 'serif' },
  lora: { id: 'lora', name: 'Lora', kind: 'serif' },
  'source-serif-4': { id: 'source-serif-4', name: 'Source Serif 4', kind: 'serif' },
  unbounded: { id: 'unbounded', name: 'Unbounded', kind: 'display' },
  comfortaa: { id: 'comfortaa', name: 'Comfortaa', kind: 'display' },
  'playfair-display': { id: 'playfair-display', name: 'Playfair Display', kind: 'display' },
  // The platform's code font: the code text of the cabinet has always been in the browser's own
  // monospace, and stays so (И8). The name says what the client sees (plan 109, §K, Оф42).
  'jetbrains-mono': { id: 'jetbrains-mono', name: 'Системный моноширинный', kind: 'mono' },
  'fira-code': { id: 'fira-code', name: 'Fira Code', kind: 'mono' },
  'roboto-mono': { id: 'roboto-mono', name: 'Roboto Mono', kind: 'mono' },
})

/** The fonts of today's cabinet. */
export const DEFAULT_FONTS = Object.freeze({
  body: 'golos',
  heading: 'unbounded',
  mono: 'jetbrains-mono',
} as const satisfies { body: BodyFontId; heading: HeadingFontId; mono: MonoFontId })
