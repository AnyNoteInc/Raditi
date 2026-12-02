import type {} from '@mui/material/themeCssVarsAugmentation'
import { createTheme, duration, type PaletteOptions, type Theme } from '@mui/material/styles'
import type { ElementType } from 'react'

import {
  defaultAppThemeTokens,
  type AppThemeTokens,
  type SchemeTokens,
} from './app-theme-tokens.ts'
import { FONT_STACKS, type FontStackId } from './font-stacks.ts'
import type { ThemePreference } from './theme-preference.ts'
import { safeTokens } from './token-guard.ts'
import { brandColors, brandCssVariables, fontFamilies } from './tokens.ts'

/**
 * The roles of an appearance that MUI has no slot for (plan 109, §E.3). MUI writes each key as a
 * variable of its own, `--mui-palette-brand-<key>` with the key as is (`--mui-palette-brand-onAccent`);
 * components read them through `theme.vars.palette.brand.*`. No channels: nothing mixes them.
 */
export type BrandPalette = {
  ground: string
  plate: string
  accent: string
  onAccent: string
  accentHover: string
  /** The 1px rim of an accent fill (the contained primary button): today's in both schemes. */
  accentEdge: string
  accentSoft: string
  highlight: string
  onHighlight: string
  markerSoft: string
  outline: string
  focus: string
  /** The user's message: today's selection tint over the surface unless an appearance sets one. */
  bubble: string
  onBubble: string
  /** `transparent` unless the appearance outlines the bubble. */
  bubbleBorder: string
  dotOk: string
  dotWaiting: string
  dotBroken: string
  dotOff: string
  shadowSoft: string
  shadowStrong: string
}

declare module '@mui/material/styles' {
  interface Palette {
    brand: BrandPalette
  }
  interface PaletteOptions {
    brand?: BrandPalette
  }
}

export type CreateAppThemeOptions = {
  /**
   * Router-aware link (next/link) for MUI `Link` and for buttons with `href`. It is passed in
   * so that ui does not import next.
   */
  linkComponent?: ElementType
  /** The account's appearance; the platform's look when absent. Checked by `safeTokens` first. */
  tokens?: AppThemeTokens
  /**
   * Where MUI declares its variables, `:root` by default. The platform theme of the locked
   * surfaces declares them on `[data-appearance-locked]` instead.
   */
  rootSelector?: string
}

/** Today's bubble: the selection tint over the surface (`feed-list.tsx`). */
const SELECTION_TINT = 'var(--mui-palette-action-selected)'

function paletteOf(
  mode: 'light' | 'dark',
  scheme: SchemeTokens,
  accentEdge: string,
): PaletteOptions {
  return {
    mode,
    common: { black: brandColors.ink, white: brandColors.white },
    action: { ...scheme.action },
    primary: { main: scheme.accentText, contrastText: scheme.onAccentText },
    secondary: { main: scheme.text, contrastText: scheme.background },
    success: { main: scheme.success, contrastText: scheme.onSuccess },
    error: { main: scheme.error, contrastText: scheme.onError },
    warning: { main: scheme.warning, contrastText: scheme.onWarning },
    info: { main: scheme.info, contrastText: scheme.onInfo },
    background: { default: scheme.background, paper: scheme.surface },
    text: { primary: scheme.text, secondary: scheme.textMuted, disabled: scheme.textDisabled },
    divider: scheme.divider,
    brand: {
      ground: scheme.ground,
      plate: scheme.plate,
      accent: scheme.accent,
      onAccent: scheme.onAccent,
      accentHover: scheme.accentHover,
      accentEdge,
      accentSoft: scheme.accentSoft,
      highlight: scheme.highlight,
      onHighlight: scheme.onHighlight,
      markerSoft: scheme.markerSoft,
      outline: scheme.outline,
      focus: scheme.focus,
      bubble: scheme.bubble ?? SELECTION_TINT,
      onBubble: scheme.onBubble,
      bubbleBorder: scheme.bubbleBorder ?? 'transparent',
      dotOk: scheme.dots.ok,
      dotWaiting: scheme.dots.waiting,
      dotBroken: scheme.dots.broken,
      dotOff: scheme.dots.off,
      shadowSoft: scheme.shadowSoft,
      shadowStrong: scheme.shadowStrong,
    },
  }
}

/** The rim of the shell's cards (plan 109, §A.6): today's divider by default. */
const CARD_BORDERS: Record<AppThemeTokens['borders'], string> = {
  hairline: 'var(--mui-palette-divider)',
  strong: 'var(--mui-palette-brand-outline)',
  none: 'transparent',
}

/**
 * The shadow of the shell's cards: none today. `none` is an empty shadow rather than the keyword,
 * so the frame can put it in a list before the ground it paints around the card.
 */
const CARD_SHADOWS: Record<AppThemeTokens['shadows'], string> = {
  none: '0 0 0 0 transparent',
  soft: '0 2px 10px 0 var(--mui-palette-brand-shadowSoft)',
  lifted:
    '0 4px 10px 0 var(--mui-palette-brand-shadowSoft), 0 16px 36px -8px var(--mui-palette-brand-shadowStrong)',
}

/**
 * Whether «Контуры полей и кнопок» (`outline`) is the account's own in either scheme. Until it is,
 * fields, outlined buttons and toggles keep MUI's outlines of today (plan 109, §K, Оф37).
 */
function ownOutline(tokens: AppThemeTokens): boolean {
  return (
    tokens.light.outline !== defaultAppThemeTokens.light.outline ||
    tokens.dark.outline !== defaultAppThemeTokens.dark.outline
  )
}

/**
 * The outline of a field, an outlined button or a toggle: `--look-control-outline` when the
 * account set one, else MUI's own colour of today, passed as `fallback`.
 */
const controlOutline = (fallback: string) => `var(--look-control-outline, ${fallback})`

/** A number as CSS writes it: no exponent, no float noise. */
function cssNumber(value: number): string {
  return String(Number(value.toFixed(4)))
}

/**
 * The scalars of an appearance as `--look-*` variables (plan 109, §E.4), declared on `:root` by
 * CssBaseline and on the locked surfaces with the platform's values. The values are built here
 * from checked numbers and ids, never taken as text.
 */
export function lookVariables(input: AppThemeTokens): Record<`--look-${string}`, string> {
  // Exported: a caller may hand it tokens nothing has checked yet (cached, so free on a rebuild).
  const tokens = safeTokens(input)
  const radiusScale = cssNumber(tokens.radiusScale)
  return {
    '--look-font-body': FONT_STACKS[tokens.fonts.body as FontStackId],
    '--look-font-heading': FONT_STACKS[tokens.fonts.heading as FontStackId],
    // The headings of pages and sections (plan 109, §K, Оф40): the body font under Unbounded, the
    // display face of the large headings, as they always were; the account's heading font else.
    '--look-font-title':
      tokens.fonts.heading === defaultAppThemeTokens.fonts.heading
        ? FONT_STACKS[tokens.fonts.body as FontStackId]
        : FONT_STACKS[tokens.fonts.heading as FontStackId],
    '--look-heading-weight': String(tokens.headingWeight),
    // The words of the agent in a chat (docs/plan/108-chat-models.md): Literata under the
    // platform's look, the account's own body font when it chose one.
    '--look-font-reply':
      tokens.fonts.body === defaultAppThemeTokens.fonts.body
        ? FONT_STACKS.literata
        : FONT_STACKS[tokens.fonts.body as FontStackId],
    // The platform's code font is no font of its own: the code text of the cabinet always fell
    // back to the browser's monospace (И8), and `initial` keeps it there, on a locked surface too.
    // The overline names its own fallback, so it stays in JetBrains Mono either way.
    '--look-font-mono':
      tokens.fonts.mono === defaultAppThemeTokens.fonts.mono
        ? 'initial'
        : FONT_STACKS[tokens.fonts.mono as FontStackId],
    '--look-radius-scale': radiusScale,
    '--look-button-radius':
      tokens.buttons === 'pill' ? '999px' : 'calc(10px * var(--look-radius-scale, 1))',
    '--look-text-scale': cssNumber(tokens.textScale),
    '--look-motion-scale': cssNumber(tokens.motion.reduced ? 0 : tokens.motion.scale),
    '--look-focus-width': `${tokens.focusWidth}px`,
    '--look-chat-width': `${Math.round(tokens.chat.width)}px`,
    '--look-gap': `${tokens.gap}px`,
    '--look-card-border': CARD_BORDERS[tokens.borders],
    '--look-card-shadow': CARD_SHADOWS[tokens.shadows],
    // `initial` makes every consumer fall back to MUI's outline of today (Оф37).
    '--look-control-outline': ownOutline(tokens) ? 'var(--mui-palette-brand-outline)' : 'initial',
  }
}

/** MUI's own durations, scaled by the appearance; today's exactly at the scale of 1. */
function durationsOf(tokens: AppThemeTokens): Record<keyof typeof duration, number> | undefined {
  const scale = tokens.motion.reduced ? 0 : tokens.motion.scale
  if (scale === 1) return undefined
  return Object.fromEntries(
    Object.entries(duration).map(([name, ms]) => [name, Math.round(ms * scale)]),
  ) as Record<keyof typeof duration, number>
}

/**
 * `light` and `dark` build a single-scheme theme; `system` builds both schemes switched by
 * `prefers-color-scheme`. Either way the server renders the right colours on the first paint,
 * so no script or local storage is needed.
 *
 * The colours come from `tokens` (the platform's look by default) through the MUI palette and the
 * `brand` group; the scalars through `--look-*`. Nothing from the tokens reaches CSS before
 * `safeTokens` checks it.
 */
export function createAppTheme(
  preference: ThemePreference = 'system',
  options: CreateAppThemeOptions = {},
): Theme {
  const { linkComponent, rootSelector } = options
  const tokens = safeTokens(options.tokens ?? defaultAppThemeTokens)
  // The rim of the vivid fill is the light scheme's accent text in both schemes, as it always was.
  const accentEdge = tokens.light.accentText
  const lightPalette = paletteOf('light', tokens.light, accentEdge)
  const darkPalette = paletteOf('dark', tokens.dark, accentEdge)
  const colorSchemes =
    preference === 'system'
      ? { light: { palette: lightPalette }, dark: { palette: darkPalette } }
      : preference === 'dark'
        ? { dark: { palette: darkPalette } }
        : { light: { palette: lightPalette } }
  const heading = { fontFamily: fontFamilies.heading, fontWeight: tokens.headingWeight } as const
  const durations = durationsOf(tokens)

  return createTheme({
    cssVariables: rootSelector ? { rootSelector } : true,
    colorSchemes,
    defaultColorScheme: preference === 'dark' ? 'dark' : 'light',
    shape: { borderRadius: Number(cssNumber(14 * tokens.radiusScale)) },
    // The curated ring of MUI 9, in the appearance's colour and width; today's by default.
    focusVisible: {
      outlineColor: 'var(--mui-palette-brand-focus)',
      outlineWidth: 'var(--look-focus-width, 2px)',
    },
    motion: { reducedMotion: tokens.motion.reduced ? 'always' : 'never' },
    ...(durations ? { transitions: { duration: durations } } : {}),
    typography: {
      fontFamily: fontFamilies.body,
      h1: { ...heading, fontSize: '3rem', lineHeight: 1.05, letterSpacing: '-0.035em' },
      h2: { ...heading, fontSize: '2.25rem', lineHeight: 1.1, letterSpacing: '-0.03em' },
      h3: { ...heading, fontSize: '1.75rem', lineHeight: 1.15, letterSpacing: '-0.02em' },
      h4: { ...heading, fontSize: '1.5rem', lineHeight: 1.2, letterSpacing: '-0.02em' },
      h5: { ...heading, fontSize: '1.25rem', lineHeight: 1.25, letterSpacing: '-0.02em' },
      h6: { ...heading, fontSize: '1.0625rem', lineHeight: 1.3, letterSpacing: '-0.01em' },
      button: { textTransform: 'none', fontWeight: 600, letterSpacing: 0 },
      overline: {
        fontFamily: fontFamilies.mono,
        fontWeight: 500,
        letterSpacing: '0.06em',
        lineHeight: 1.6,
      },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          ':root': { ...brandCssVariables, ...lookVariables(tokens) },
          // More contrast asked by the system: hairline rims of the shell's cards become strong
          // (§B.3). Locked surfaces declare their own rim and keep it.
          ...(tokens.borders === 'hairline'
            ? {
                '@media (prefers-contrast: more)': {
                  ':root': { '--look-card-border': CARD_BORDERS.strong },
                },
              }
            : {}),
          // Larger text for the whole cabinet: every size in rem follows the root.
          ...(tokens.textScale === 1
            ? {}
            : { html: { fontSize: 'calc(100% * var(--look-text-scale))' } }),
        },
      },
      MuiButtonBase: {
        defaultProps: linkComponent ? { LinkComponent: linkComponent } : {},
      },
      MuiLink: {
        // Colour alone does not tell links from graphite text (WCAG 1.4.1).
        defaultProps: {
          underline: 'always',
          ...(linkComponent ? { component: linkComponent } : {}),
        },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: { borderRadius: 'var(--look-button-radius, 999px)' },
          // «Контуры полей и кнопок» (Оф37); MUI's own rim of today otherwise. A semantic colour
          // (error, success…) keeps its tinted rim.
          outlined: ({ ownerState }) =>
            ownerState.color === undefined ||
            ownerState.color === 'primary' ||
            ownerState.color === 'secondary' ||
            ownerState.color === 'inherit'
              ? { borderColor: controlOutline('var(--variant-outlinedBorder, currentColor)') }
              : {},
          // Vivid fills have dark labels; text and outlined actions retain accessible text hues.
          contained: ({ ownerState, theme }) =>
            ownerState.color === 'primary'
              ? {
                  backgroundColor: theme.vars.palette.brand.accent,
                  color: theme.vars.palette.brand.onAccent,
                  border: `1px solid ${theme.vars.palette.brand.accentEdge}`,
                  '&:hover:not(.Mui-disabled)': {
                    backgroundColor: theme.vars.palette.brand.accentHover,
                  },
                  '&.Mui-disabled': { borderColor: 'transparent' },
                }
              : {},
          sizeMedium: { minHeight: 44, paddingInline: 18 },
          sizeLarge: { minHeight: 52, paddingInline: 26, fontSize: '1rem' },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          notchedOutline: ({ theme }) => ({
            borderColor: controlOutline(theme.alpha(theme.vars.palette.common.onBackground, 0.23)),
          }),
        },
      },
      MuiToggleButton: {
        styleOverrides: {
          root: ({ theme }) => ({ borderColor: controlOutline(theme.vars.palette.divider) }),
        },
      },
      MuiPaper: {
        styleOverrides: { root: { backgroundImage: 'none' } },
      },
      MuiCard: {
        defaultProps: { variant: 'outlined' },
        // Through the variable, so a locked card keeps the platform's corners.
        styleOverrides: { root: { borderRadius: 'calc(22px * var(--look-radius-scale, 1))' } },
      },
      MuiAlert: {
        styleOverrides: { root: { alignItems: 'flex-start' } },
      },
      MuiSnackbar: {
        // Informational notices live in the upper right corner (the owner's request of 02.12.2026).
        defaultProps: { anchorOrigin: { vertical: 'top', horizontal: 'right' } },
      },
      MuiMenuItem: {
        // MUI keeps an item on one line: a hint longer than its menu then widens the list past
        // the paper, and the list scrolls sideways under the finger or the focus. An item wraps
        // instead; a menu sized by its content still lays it out on one line while there is room.
        styleOverrides: { root: { whiteSpace: 'normal' } },
      },
    },
  })
}
