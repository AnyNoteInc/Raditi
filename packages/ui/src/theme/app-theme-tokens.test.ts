// @vitest-environment node
import { getContrastRatio } from '@mui/material/styles'
import { describe, expect, it } from 'vitest'

import { blueTokens, platformCopy } from './__fixtures__/tokens.ts'
import {
  defaultAppThemeTokens,
  isDefaultAppThemeTokens,
  sameAppThemeTokens,
  type AppThemeTokens,
} from './app-theme-tokens.ts'
import {
  BODY_FONT_IDS,
  FONT_STACKS,
  HEADING_FONT_IDS,
  MONO_FONT_IDS,
  type FontStackId,
} from './font-stacks.ts'
import { safeTokens } from './token-guard.ts'
import { brandColorRoles, brandColors, semanticColors, statusDotColors } from './tokens.ts'

const lower = (hex: string) => hex.toLowerCase()

describe('defaultAppThemeTokens', () => {
  const { light, dark } = defaultAppThemeTokens

  it('are the palettes of tokens.ts, in lowercase hex', () => {
    expect(light).toMatchObject({
      ground: lower(brandColors.paper2),
      background: lower(brandColors.paper),
      surface: lower(brandColors.card),
      plate: lower(brandColors.card),
      text: lower(brandColors.ink),
      textMuted: lower(brandColors.graphite),
      textDisabled: brandColorRoles.inkMuted,
      divider: lower(brandColors.rule),
      accent: lower(brandColors.accent),
      onAccent: lower(brandColorRoles.onAccent),
      accentText: lower(brandColors.accentText),
      onAccentText: lower(brandColors.white),
      highlight: lower(brandColors.marker),
      focus: lower(brandColors.accentText),
      bubble: null,
      bubbleBorder: null,
      success: lower(semanticColors.light.success),
      error: lower(semanticColors.light.error),
      warning: lower(semanticColors.light.warning),
      info: lower(semanticColors.light.info),
    })
    expect(dark).toMatchObject({
      ground: lower(brandColors.ink),
      background: lower(brandColors.ink),
      surface: lower(brandColors.ink2),
      text: lower(brandColors.snow),
      textMuted: lower(brandColors.onInk),
      textDisabled: brandColorRoles.snowMuted,
      divider: lower(brandColors.ruleInk),
      outline: lower(brandColors.onInk),
      accentText: lower(brandColors.accentLight),
      onAccentText: lower(brandColors.ink),
      focus: lower(brandColors.accentLight),
      success: lower(semanticColors.dark.success),
      error: lower(semanticColors.dark.error),
      warning: lower(semanticColors.dark.warning),
      info: lower(semanticColors.dark.info),
      onSuccess: lower(brandColors.ink),
    })
    for (const scheme of [light, dark]) {
      expect(scheme.dots).toEqual({
        ok: lower(statusDotColors.ok),
        waiting: lower(statusDotColors.waiting),
        broken: lower(statusDotColors.broken),
        off: lower(statusDotColors.off),
      })
    }
  })

  it('compute the mixed roles to the hex a browser paints, in sRGB', () => {
    // color-mix(in srgb, accent 65%, marker): 255, 138.5, 48.25.
    expect(light.accentHover).toBe('#ff8b30')
    expect(dark.accentHover).toBe('#ff8b30')
    // ruleStrong, the outline of a control: color-mix(in srgb, graphite 70%, rule).
    expect(light.outline).toBe('#8d7968')
    // accentSoft and markerSoft mix with the background of their own scheme.
    expect(light.accentSoft).toBe('#ffe1cc')
    expect(dark.accentSoft).toBe('#472413')
    expect(light.markerSoft).toBe('#ffd479')
    expect(dark.markerSoft).toBe('#bd9137')
  })

  it('keep the outline of a control at 3:1 and the label of the fill readable', () => {
    for (const surface of [light.background, light.surface, light.ground]) {
      expect(getContrastRatio(light.outline, surface)).toBeGreaterThanOrEqual(3)
    }
    expect(getContrastRatio(light.accentHover, light.onAccent)).toBeGreaterThanOrEqual(4.5)
    expect(getContrastRatio(light.accentHover, light.accent)).toBeGreaterThanOrEqual(1.2)
  })

  it('derive the alphas in the format of tokens.ts', () => {
    expect(light.action.hover).toBe('rgba(36, 23, 16, 0.04)')
    expect(dark.action.active).toBe(lower(brandColors.snow))
    expect(dark.action.selected).toBe('rgba(255, 241, 222, 0.16)')
    expect(light.shadowSoft).toBe('rgba(36, 23, 16, 0.24)')
    expect(light.shadowStrong).toBe('rgba(36, 23, 16, 0.45)')
    // A shadow darkens in both schemes, as `--raditi-shadow-*` always did.
    expect(dark.shadowSoft).toBe(brandColorRoles.shadowSoft)
    expect(dark.shadowStrong).toBe(brandColorRoles.shadowStrong)
  })

  it('paint the cabinet ground solid, in paper2 and ink', () => {
    expect(defaultAppThemeTokens.backdrop).toEqual({
      kind: 'solid',
      color: { light: '#f3e7d5', dark: '#241710' },
    })
    expect(defaultAppThemeTokens).toMatchObject({
      fonts: { body: 'golos', heading: 'unbounded', mono: 'jetbrains-mono' },
      headingWeight: 600,
      textScale: 1,
      radiusScale: 1,
      buttons: 'pill',
      focusWidth: 2,
      motion: { scale: 1, reduced: false },
      chat: { width: 780, userBubble: 'soft', agentBubble: 'plain', wallpaper: false },
      gap: 10,
    })
  })

  it('pass their own guard and cannot be changed', () => {
    expect(safeTokens(structuredClone(defaultAppThemeTokens))).toEqual(defaultAppThemeTokens)
    expect(Object.isFrozen(defaultAppThemeTokens.light.action)).toBe(true)
    expect(() => {
      ;(defaultAppThemeTokens.light as { accent: string }).accent = '#000000'
    }).toThrow(TypeError)
  })

  it('are told from another appearance whatever the order of the keys', () => {
    const reordered = Object.fromEntries(Object.entries(platformCopy()).reverse()) as AppThemeTokens

    expect(isDefaultAppThemeTokens(reordered)).toBe(true)
    expect(isDefaultAppThemeTokens(blueTokens())).toBe(false)
    expect(sameAppThemeTokens(blueTokens(), blueTokens())).toBe(true)
    const narrower = platformCopy()
    narrower.chat.width = 680
    expect(isDefaultAppThemeTokens(narrower)).toBe(false)
  })
})

describe('FONT_STACKS', () => {
  // The families each @fontsource-variable package declares (plan 109, contracts §0).
  const families: Record<FontStackId, string> = {
    golos: 'var(--font-golos, "Golos Text")',
    onest: '"Onest Variable"',
    inter: '"Inter Variable"',
    manrope: '"Manrope Variable"',
    rubik: '"Rubik Variable"',
    nunito: '"Nunito Variable"',
    commissioner: '"Commissioner Variable"',
    geologica: '"Geologica Variable"',
    montserrat: '"Montserrat Variable"',
    literata: '"Literata Variable"',
    lora: '"Lora Variable"',
    'source-serif-4': '"Source Serif 4 Variable"',
    unbounded: 'var(--font-unbounded, "Unbounded")',
    comfortaa: '"Comfortaa Variable"',
    'playfair-display': '"Playfair Display Variable"',
    'jetbrains-mono': 'var(--font-jetbrains, "JetBrains Mono")',
    'fira-code': '"Fira Code Variable"',
    'roboto-mono': '"Roboto Mono Variable"',
  }

  it('keep the stacks the platform has always used for its three fonts', () => {
    expect(FONT_STACKS.golos).toBe(
      'var(--font-golos, "Golos Text"), "Segoe UI", "Helvetica Neue", Arial, sans-serif',
    )
    expect(FONT_STACKS.unbounded).toBe('var(--font-unbounded, "Unbounded"), Verdana, sans-serif')
    expect(FONT_STACKS['jetbrains-mono']).toBe(
      'var(--font-jetbrains, "JetBrains Mono"), ui-monospace, Menlo, monospace',
    )
  })

  it.each(Object.entries(families))('start %s with the family of its package', (id, family) => {
    const stack = FONT_STACKS[id as FontStackId]

    expect(stack.startsWith(`${family}, `)).toBe(true)
    expect(stack).toMatch(/(?:sans-serif|serif|monospace)$/)
    expect(stack).not.toMatch(/[;{}<>\\]|url\(|@/)
  })

  it('group every font, each group from the list', () => {
    expect(Object.keys(families).sort()).toEqual(Object.keys(FONT_STACKS).sort())
    expect(new Set([...BODY_FONT_IDS, ...HEADING_FONT_IDS, ...MONO_FONT_IDS])).toEqual(
      new Set(Object.keys(FONT_STACKS)),
    )
    expect(HEADING_FONT_IDS).toEqual(expect.arrayContaining([...BODY_FONT_IDS]))
    expect(BODY_FONT_IDS).not.toContain('unbounded')
  })
})
