// @vitest-environment node
import CssBaseline from '@mui/material/CssBaseline'
import { createTheme, getContrastRatio, ThemeProvider } from '@mui/material/styles'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { blueTokens, platformCopy, poisonedTokens } from './__fixtures__/tokens.ts'
import { defaultAppThemeTokens } from './app-theme-tokens.ts'
import { createAppTheme, lookVariables } from './create-app-theme.ts'
import { brandColorRoles, brandColors, brandCssVariables, statusDotColors } from './tokens.ts'

const lower = (hex: string) => hex.toLowerCase()

function mixed(role: string): string {
  const match =
    /^color-mix\(in srgb, var\((--raditi-[a-z0-9-]+)\) (\d+)%, var\((--raditi-[a-z0-9-]+)\)\)$/.exec(
      role,
    )
  if (!match) throw new Error(`Not a mix of two palette tokens: ${role}`)
  const [, first, percent, second] = match
  const share = Number(percent) / 100
  const channels = (name: string | undefined) => {
    const hex = name ? brandCssVariables[name as `--raditi-${string}`] : undefined
    if (!hex || !/^#[0-9A-F]{6}$/.test(hex)) throw new Error(`Not a base colour: ${name}`)
    return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
  }
  const [from, to] = [channels(first), channels(second)]
  const mix = from.map((value, index) => Math.round(value * share + (to[index] ?? 0) * (1 - share)))
  return `rgb(${mix.join(', ')})`
}

const sheetOf = (theme: ReturnType<typeof createAppTheme>) =>
  renderToStaticMarkup(
    createElement(ThemeProvider, {
      theme,
      storageManager: null,
      children: createElement(CssBaseline),
    }),
  ).replace(/\s+/g, '')

describe('createAppTheme', () => {
  it('supports light, dark, and system media schemes through CSS variables', () => {
    expect(createAppTheme('light').vars.palette.primary.main).toMatch(
      /^var\(--mui-palette-primary-main/,
    )
    const system = createAppTheme()
    expect(system.colorSchemeSelector).toBe('media')
    expect(JSON.stringify(system.generateStyleSheets())).toContain(
      '@media (prefers-color-scheme: dark)',
    )
  })

  it.each(['light', 'dark'] as const)(
    'maintains WCAG contrast for primary actions, hover, outlines, and status dots in %s mode',
    (mode) => {
      const { palette } = createAppTheme(mode)
      expect(
        getContrastRatio(palette.primary.main, palette.primary.contrastText),
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        getContrastRatio(palette.primary.main, palette.background.paper),
      ).toBeGreaterThanOrEqual(4.5)
      expect(getContrastRatio(brandColors.accent, brandColorRoles.onAccent)).toBeGreaterThanOrEqual(
        4.5,
      )
      for (const dot of Object.values(statusDotColors)) {
        expect(getContrastRatio(dot, palette.background.default)).toBeGreaterThanOrEqual(3)
        expect(getContrastRatio(dot, palette.background.paper)).toBeGreaterThanOrEqual(3)
      }
    },
  )

  it('keeps control outlines and accent hover contrast accessible', () => {
    const outline = mixed(brandColorRoles.ruleStrong)
    for (const surface of [brandColors.paper, brandColors.paper2, brandColors.card]) {
      expect(getContrastRatio(outline, surface)).toBeGreaterThanOrEqual(3)
    }
    const hover = mixed(brandColorRoles.accentHover)
    expect(getContrastRatio(hover, brandColorRoles.onAccent)).toBeGreaterThanOrEqual(4.5)
    expect(getContrastRatio(hover, brandColors.accent)).toBeGreaterThanOrEqual(1.2)
  })

  it('wires linkComponent only when provided', () => {
    const RouterLink = () => null
    const wired = createAppTheme('light', { linkComponent: RouterLink })
    expect(wired.components?.MuiLink?.defaultProps).toMatchObject({ component: RouterLink })
    expect(wired.components?.MuiButtonBase?.defaultProps?.LinkComponent).toBe(RouterLink)

    const plain = createAppTheme('light')
    expect(plain.components?.MuiLink?.defaultProps).not.toHaveProperty('component')
    expect(plain.components?.MuiButtonBase?.defaultProps).not.toHaveProperty('LinkComponent')
  })
})

describe('createAppTheme with custom appearance tokens', () => {
  it('applies custom palette, radius, motion, reduced motion, and text scale', () => {
    const tokens = poisonedTokens()
    const themed = createAppTheme('light', { tokens })
    expect(themed.palette.primary.main).toBe(tokens.light.accentText)
    expect(themed.palette.brand.accent).toBe(tokens.light.accent)
    expect(themed.palette.common).toMatchObject({
      black: brandColors.ink,
      white: brandColors.white,
    })

    const scaled = platformCopy()
    scaled.radiusScale = 0.7
    scaled.textScale = 1.125
    scaled.motion = { scale: 1.5, reduced: false }
    const scaledTheme = createAppTheme('light', { tokens: scaled })
    const scaledHtml = sheetOf(scaledTheme)
    expect(scaledTheme.shape.borderRadius).toBe(9.8)
    expect(scaledHtml).toContain('--look-radius-scale:0.7;')
    expect(scaledHtml).toContain('--look-text-scale:1.125;')
    expect(scaledTheme.transitions.duration.standard).toBe(
      Math.round(createTheme().transitions.duration.standard * 1.5),
    )

    const reduced = platformCopy()
    reduced.motion = { scale: 0, reduced: true }
    const still = createAppTheme('light', { tokens: reduced })
    expect(still.motion.reducedMotion).toBe('always')
    expect(Object.values(still.transitions.duration).every((ms) => ms === 0)).toBe(true)
  })

  it('rejects CSS injection in lookVariables and createAppTheme and falls back to platform defaults', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    const badVars = { ...platformCopy(), radiusScale: '1);}body{x:url(//e)' } as unknown
    const variables = lookVariables(badVars as typeof defaultAppThemeTokens)
    expect(variables).toEqual(lookVariables(defaultAppThemeTokens))
    expect(JSON.stringify(variables)).not.toContain('url(')
    expect(error).toHaveBeenCalledWith('appearance_tokens_rejected at radiusScale')

    const badTokens = blueTokens()
    badTokens.light.accent = 'red;}</style><script>'
    const fallback = createAppTheme('light', { tokens: badTokens })
    expect(fallback.palette.brand.accent).toBe(lower(brandColors.accent))
    expect(fallback.palette.primary.main).toBe(lower(brandColors.accentText))
    expect(String(error.mock.calls.at(-1))).not.toContain('script')

    error.mockRestore()
  })

  it.each(['light', 'dark', 'system'] as const)(
    'scopes locked surface CSS variables to [data-appearance-locked] for %s',
    (preference) => {
      const theme = createAppTheme(preference, { rootSelector: '[data-appearance-locked]' })
      const selectors = JSON.stringify(theme.generateStyleSheets())
      expect(selectors).toContain('"[data-appearance-locked]":{')
      expect(selectors).not.toContain(':root')
      expect(theme.rootSelector).toBe('[data-appearance-locked]')
    },
  )
})
