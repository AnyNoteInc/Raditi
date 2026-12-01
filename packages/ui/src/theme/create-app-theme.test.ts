// @vitest-environment node
import CssBaseline from '@mui/material/CssBaseline'
import { alpha, createTheme, getContrastRatio, ThemeProvider } from '@mui/material/styles'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { blueTokens, platformCopy, poisonedTokens } from './__fixtures__/tokens.ts'
import { defaultAppThemeTokens } from './app-theme-tokens.ts'
import { createAppTheme, lookVariables } from './create-app-theme.ts'
import {
  brandColorRoles,
  brandColors,
  brandCssVariables,
  motionTokens,
  semanticColors,
  statusDotColors,
} from './tokens.ts'

/** The tokens of an appearance are lowercase hex; tokens.ts writes them in capitals. */
const lower = (hex: string) => hex.toLowerCase()

/** The colour of a role mixed in CSS from two palette tokens, as a browser computes it in sRGB. */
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

/** `rgb(r, g, b)` → `#rrggbb`. */
function hexOf(rgb: string): string {
  const channels = rgb.match(/\d+/g) ?? []
  return `#${channels.map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')}`
}

describe('createAppTheme', () => {
  it('builds the light scheme from the brand tokens', () => {
    const theme = createAppTheme('light')

    expect(theme.palette.mode).toBe('light')
    expect(theme.palette.primary.main).toBe(lower(brandColors.accentText))
    expect(theme.palette.primary.contrastText).toBe(lower(brandColors.white))
    expect(theme.palette.background.default).toBe(lower(brandColors.paper))
    expect(theme.palette.background.paper).toBe(lower(brandColors.card))
    expect(theme.palette.text.primary).toBe(lower(brandColors.ink))
    expect(theme.palette.text.secondary).toBe(lower(brandColors.graphite))
    expect(theme.palette.divider).toBe(lower(brandColors.rule))
    expect(Object.keys(theme.colorSchemes)).toEqual(['light'])
  })

  it('builds the dark scheme with an accessible warm accent', () => {
    const theme = createAppTheme('dark')

    expect(theme.palette.mode).toBe('dark')
    expect(theme.palette.primary.main).toBe(lower(brandColors.accentLight))
    expect(theme.palette.primary.contrastText).toBe(lower(brandColors.ink))
    expect(theme.palette.background.default).toBe(lower(brandColors.ink))
    expect(theme.palette.background.paper).toBe(lower(brandColors.ink2))
    expect(theme.palette.text.primary).toBe(lower(brandColors.snow))
    expect(Object.keys(theme.colorSchemes)).toEqual(['dark'])
  })

  it('switches both schemes by prefers-color-scheme for the system preference', () => {
    const theme = createAppTheme('system')

    expect(theme.colorSchemeSelector).toBe('media')
    expect(theme.colorSchemes.light?.palette.primary.main).toBe(lower(brandColors.accentText))
    expect(theme.colorSchemes.dark?.palette.primary.main).toBe(lower(brandColors.accentLight))
    expect(JSON.stringify(theme.generateStyleSheets())).toContain(
      '@media (prefers-color-scheme: dark)',
    )
  })

  it('defaults to the system preference', () => {
    expect(createAppTheme().colorSchemeSelector).toBe('media')
  })

  it.each(['light', 'dark'] as const)(
    'keeps primary button labels and text actions readable in %s mode',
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
    },
  )

  it.each(['light', 'dark'] as const)('keeps status dots visible in %s mode', (mode) => {
    const { background } = createAppTheme(mode).palette
    for (const dot of Object.values(statusDotColors)) {
      expect(getContrastRatio(dot, background.default)).toBeGreaterThanOrEqual(3)
      expect(getContrastRatio(dot, background.paper)).toBeGreaterThanOrEqual(3)
    }
  })

  it('renders colours through CSS variables', () => {
    const theme = createAppTheme('light')

    expect(theme.vars.palette.primary.main).toMatch(/^var\(--mui-palette-primary-main/)
  })

  it.each(['light', 'dark', 'system'] as const)(
    'emits every shared brand variable into the initial server stylesheet for %s',
    (preference) => {
      const theme = createAppTheme(preference)
      const html = renderToStaticMarkup(
        createElement(ThemeProvider, {
          theme,
          storageManager: null,
          children: createElement(CssBaseline),
        }),
      ).replace(/\s+/g, '')

      expect(html).toContain(':root{--raditi-paper:')
      for (const [name, value] of Object.entries(brandCssVariables)) {
        expect(html).toContain(`${name}:${value.replace(/\s+/g, '')};`)
      }
      expect(brandCssVariables['--raditi-paper-2']).toBe(brandColors.paper2)
      expect(brandCssVariables['--raditi-ink-2']).toBe(brandColors.ink2)
      expect(brandCssVariables['--raditi-on-ink']).toBe(brandColors.onInk)
    },
  )

  it.each(['light', 'dark'] as const)('preserves the central semantic roles for %s', (mode) => {
    const theme = createAppTheme(mode)
    for (const role of ['success', 'error', 'warning', 'info'] as const) {
      expect(theme.palette[role].main).toBe(lower(semanticColors[mode][role]))
    }
    expect(theme.palette.text.disabled).toBe(
      mode === 'light' ? brandColorRoles.inkMuted : brandColorRoles.snowMuted,
    )
  })

  it.each(['light', 'dark'] as const)(
    'derives hover and selection from the brand foreground for %s',
    (mode) => {
      const { palette } = createAppTheme(mode)
      const foreground = mode === 'light' ? brandColors.ink : brandColors.snow

      expect(palette.action.hover).toBe(alpha(foreground, mode === 'light' ? 0.04 : 0.08))
      expect(palette.action.selected).toBe(alpha(foreground, mode === 'light' ? 0.08 : 0.16))
      expect(palette.common.black).toBe(brandColors.ink)
      expect(palette.common.white).toBe(brandColors.white)
    },
  )

  it('derives the outline of a control from the palette, at 3:1 against the light surfaces', () => {
    const outline = mixed(brandColorRoles.ruleStrong)

    expect(brandCssVariables['--raditi-rule-strong']).toBe(brandColorRoles.ruleStrong)
    for (const surface of [brandColors.paper, brandColors.paper2, brandColors.card]) {
      expect(getContrastRatio(outline, surface)).toBeGreaterThanOrEqual(3)
    }
    // The divider it replaces on controls stays a decoration.
    expect(getContrastRatio(brandColors.rule, brandColors.paper)).toBeLessThan(3)
    // Not for the amber fields.
    expect(getContrastRatio(outline, brandColors.marker)).toBeLessThan(3)
  })

  it('keeps the hover of the vivid fill readable and apart from the fill at rest', () => {
    const hover = mixed(brandColorRoles.accentHover)

    expect(getContrastRatio(hover, brandColorRoles.onAccent)).toBeGreaterThanOrEqual(4.5)
    // At 85% of the accent the two fills were 1.08:1 apart and could not be told from each other.
    expect(getContrastRatio(hover, brandColors.accent)).toBeGreaterThanOrEqual(1.2)
    // White never stands on the fill, hovered or not.
    expect(getContrastRatio(hover, brandColors.white)).toBeLessThan(4.5)
  })

  it.each(['light', 'dark'] as const)(
    'gives the contained primary button the vivid fill and its hover in %s mode',
    (mode) => {
      const theme = createAppTheme(mode)
      const contained = theme.components?.MuiButton?.styleOverrides?.contained
      if (typeof contained !== 'function') throw new Error('No rule for the contained button')
      const rule = contained({ ownerState: { color: 'primary' }, theme } as never)

      // Through the brand variables, so an appearance repaints it and a locked surface does not.
      const { brand } = theme.vars.palette
      expect(rule).toMatchObject({
        backgroundColor: brand.accent,
        color: brand.onAccent,
        border: `1px solid ${brand.accentEdge}`,
        '&:hover:not(.Mui-disabled)': { backgroundColor: brand.accentHover },
      })
      expect(brand.accent).toMatch(/^var\(--mui-palette-brand-accent/)
      // Their values are today's in both schemes: the fill, its ink label, the rim and the hover.
      expect(theme.palette.brand).toMatchObject({
        accent: lower(brandColors.accent),
        onAccent: lower(brandColors.ink),
        accentEdge: lower(brandColors.accentText),
        accentHover: hexOf(mixed(brandColorRoles.accentHover)),
      })
    },
  )

  it('publishes one radius for pills and no shadow role that repeats another', () => {
    expect(brandCssVariables['--raditi-radius-pill']).toBe('999px')
    expect(createAppTheme('light').components?.MuiButton?.styleOverrides?.root).toMatchObject({
      borderRadius: 'var(--look-button-radius, 999px)',
    })
    expect(lookVariables(defaultAppThemeTokens)['--look-button-radius']).toBe(
      brandCssVariables['--raditi-radius-pill'],
    )
    // The medium shadow stood one hundredth of opacity from the soft one.
    expect(Object.keys(brandCssVariables).filter((name) => name.includes('shadow'))).toEqual([
      '--raditi-shadow-soft',
      '--raditi-shadow-strong',
    ])
  })

  it('lets an item of a menu wrap, so a long hint does not push the list sideways', () => {
    for (const mode of ['light', 'dark'] as const) {
      expect(createAppTheme(mode).components?.MuiMenuItem?.styleOverrides?.root).toMatchObject({
        whiteSpace: 'normal',
      })
    }
  })

  it('publishes the curves and the short durations of controls apart from the palette', () => {
    expect(brandCssVariables['--raditi-ease-out']).toBe('cubic-bezier(0.16, 1, 0.3, 1)')
    expect(brandCssVariables['--raditi-ease-in-out']).toBe('cubic-bezier(0.65, 0, 0.35, 1)')
    expect(brandCssVariables['--raditi-motion-press']).toBe('90ms')
    expect(brandCssVariables['--raditi-motion-fast']).toBe('160ms')
    expect(brandCssVariables['--raditi-motion-base']).toBe('240ms')
    // A press is shorter than its release, a hover shorter than a change of state.
    const [press, fast, base] = [
      motionTokens.motionPress,
      motionTokens.motionFast,
      motionTokens.motionBase,
    ].map((duration) => Number.parseInt(duration, 10))
    expect(press).toBeLessThan(fast ?? 0)
    expect(fast).toBeLessThan(base ?? 0)
    // A token of motion is no colour and no role of one.
    for (const key of Object.keys(motionTokens)) {
      expect({ ...brandColors, ...brandColorRoles }).not.toHaveProperty(key)
    }
    // The cabinet and the forms keep the transitions of MUI: the scale is for the landing.
    expect(createAppTheme('light').transitions.duration).toEqual(createTheme().transitions.duration)
    expect(createAppTheme('light').transitions.easing).toEqual(createTheme().transitions.easing)
  })

  it('takes the fonts from the appearance, then from the next/font variables, with fallbacks', () => {
    const { typography } = createAppTheme('light')

    expect(typography.fontFamily).toMatch(
      /^var\(--look-font-body, var\(--font-golos, "Golos Text"\)/,
    )
    expect(typography.h1.fontFamily).toMatch(
      /^var\(--look-font-heading, var\(--font-unbounded, "Unbounded"\)/,
    )
    expect(typography.overline.fontFamily).toMatch(
      /^var\(--look-font-mono, var\(--font-jetbrains, "JetBrains Mono"\)/,
    )
    expect(typography.button.textTransform).toBe('none')
  })

  it('uses the given link component for MUI links and link buttons', () => {
    const RouterLink = () => null
    const theme = createAppTheme('light', { linkComponent: RouterLink })

    expect(theme.components?.MuiLink?.defaultProps).toMatchObject({ component: RouterLink })
    expect(theme.components?.MuiButtonBase?.defaultProps?.LinkComponent).toBe(RouterLink)
  })

  it('keeps plain anchors without a link component', () => {
    const theme = createAppTheme('light')

    expect(theme.components?.MuiLink?.defaultProps).not.toHaveProperty('component')
    expect(theme.components?.MuiButtonBase?.defaultProps).not.toHaveProperty('LinkComponent')
  })
})

describe('createAppTheme with an appearance', () => {
  const sheetOf = (theme: ReturnType<typeof createAppTheme>) =>
    renderToStaticMarkup(
      createElement(ThemeProvider, {
        theme,
        storageManager: null,
        children: createElement(CssBaseline),
      }),
    ).replace(/\s+/g, '')

  it.each(['light', 'dark'] as const)('paints the palette from the tokens in %s mode', (mode) => {
    const tokens = poisonedTokens()
    const scheme = tokens[mode]
    const { palette } = createAppTheme(mode, { tokens })

    expect(palette.primary.main).toBe(scheme.accentText)
    expect(palette.primary.contrastText).toBe(scheme.onAccentText)
    expect(palette.secondary.main).toBe(scheme.text)
    expect(palette.background).toMatchObject({
      default: scheme.background,
      paper: scheme.surface,
    })
    expect(palette.text).toMatchObject({
      primary: scheme.text,
      secondary: scheme.textMuted,
      disabled: scheme.textDisabled,
    })
    expect(palette.divider).toBe(scheme.divider)
    for (const role of ['success', 'error', 'warning', 'info'] as const) {
      const on = `on${role[0]?.toUpperCase()}${role.slice(1)}` as `on${Capitalize<typeof role>}`
      expect(palette[role]).toMatchObject({ main: scheme[role], contrastText: scheme[on] })
    }
    expect(palette.action).toMatchObject(scheme.action)
    expect(palette.brand).toEqual({
      ground: scheme.ground,
      plate: scheme.plate,
      accent: scheme.accent,
      onAccent: scheme.onAccent,
      accentHover: scheme.accentHover,
      accentEdge: tokens.light.accentText,
      accentSoft: scheme.accentSoft,
      highlight: scheme.highlight,
      onHighlight: scheme.onHighlight,
      markerSoft: scheme.markerSoft,
      outline: scheme.outline,
      focus: scheme.focus,
      bubble: scheme.bubble,
      onBubble: scheme.onBubble,
      bubbleBorder: scheme.bubbleBorder,
      dotOk: scheme.dots.ok,
      dotWaiting: scheme.dots.waiting,
      dotBroken: scheme.dots.broken,
      dotOff: scheme.dots.off,
      shadowSoft: scheme.shadowSoft,
      shadowStrong: scheme.shadowStrong,
    })
    // The brand never leaks into the constants of the platform.
    expect(palette.common).toMatchObject({ black: brandColors.ink, white: brandColors.white })
  })

  it('emits each brand role as --mui-palette-brand-<key>, the key kept in camelCase', () => {
    const tokens = blueTokens()
    const html = sheetOf(createAppTheme('system', { tokens }))

    for (const [key, value] of Object.entries(createAppTheme('light', { tokens }).palette.brand)) {
      expect(html).toContain(`--mui-palette-brand-${key}:${value.replace(/\s+/g, '')};`)
    }
    expect(html).toContain('--mui-palette-brand-onAccent:#241710;')
    expect(html).toContain('--mui-palette-brand-accent:#2f6feb;')
    // The dark scheme has its own accent text.
    expect(html).toMatch(
      /@media\(prefers-color-scheme:dark\)\{:root\{[^}]*--mui-palette-primary-main:#8ab4ff;/,
    )
    expect(createAppTheme('light').vars.palette.brand.onAccent).toBe(
      'var(--mui-palette-brand-onAccent, #241710)',
    )
  })

  it('keeps the bubble of today until the appearance sets one', () => {
    expect(createAppTheme('light', { tokens: blueTokens() }).palette.brand).toMatchObject({
      bubble: 'var(--mui-palette-action-selected)',
      bubbleBorder: 'transparent',
    })
    // Tokens are values: a changed appearance is a new object.
    const tokens = blueTokens()
    tokens.light.bubble = '#2f6feb'
    tokens.light.bubbleBorder = '#1f4fb0'
    expect(createAppTheme('light', { tokens }).palette.brand).toMatchObject({
      bubble: '#2f6feb',
      bubbleBorder: '#1f4fb0',
    })
  })

  it('paints the contained primary button from the brand variables of the appearance', () => {
    const theme = createAppTheme('light', { tokens: blueTokens() })
    const contained = theme.components?.MuiButton?.styleOverrides?.contained
    if (typeof contained !== 'function') throw new Error('No rule for the contained button')

    expect(contained({ ownerState: { color: 'primary' }, theme } as never)).toMatchObject({
      backgroundColor: 'var(--mui-palette-brand-accent, #2f6feb)',
      border: '1px solid var(--mui-palette-brand-accentEdge, #1f4fb0)',
      '&:hover:not(.Mui-disabled)': {
        backgroundColor: 'var(--mui-palette-brand-accentHover, #5a8cf0)',
      },
    })
    expect(contained({ ownerState: { color: 'secondary' }, theme } as never)).toEqual({})
  })

  it('scales the corners and shapes the buttons from the tokens', () => {
    const tokens = platformCopy()
    tokens.radiusScale = 0.7
    tokens.buttons = 'rounded'
    const theme = createAppTheme('light', { tokens })
    const html = sheetOf(theme)

    expect(theme.shape.borderRadius).toBe(9.8)
    expect(html).toContain('--mui-shape-borderRadius:9.8px;')
    expect(html).toContain('--look-radius-scale:0.7;')
    expect(html).toContain('--look-button-radius:calc(10px*var(--look-radius-scale,1));')
    expect(theme.components?.MuiCard?.styleOverrides?.root).toMatchObject({
      borderRadius: 'calc(22px * var(--look-radius-scale, 1))',
    })
  })

  it('slows the transitions down, or stills them, with the motion of the tokens', () => {
    const calm = platformCopy()
    calm.motion = { scale: 1.5, reduced: false }
    const reduced = platformCopy()
    reduced.motion = { scale: 0, reduced: true }
    const standard = createTheme().transitions.duration

    expect(createAppTheme('light', { tokens: calm }).transitions.duration).toMatchObject({
      standard: Math.round(standard.standard * 1.5),
      shortest: Math.round(standard.shortest * 1.5),
    })
    expect(createAppTheme('light', { tokens: calm }).motion.reducedMotion).toBe('never')
    const still = createAppTheme('light', { tokens: reduced })
    expect(still.motion.reducedMotion).toBe('always')
    expect(Object.values(still.transitions.duration).every((ms) => ms === 0)).toBe(true)
    expect(sheetOf(still)).toContain('--look-motion-scale:0;')
    expect(createAppTheme('light').motion.reducedMotion).toBe('never')
  })

  it('draws the focus ring in the brand colour and the width of the tokens', () => {
    const tokens = platformCopy()
    tokens.focusWidth = 3
    const theme = createAppTheme('light', { tokens })

    expect(theme.focusVisible).toMatchObject({
      outlineStyle: 'solid',
      outlineColor: 'var(--mui-palette-brand-focus)',
      outlineWidth: 'var(--look-focus-width, 2px)',
    })
    expect(sheetOf(theme)).toContain('--look-focus-width:3px;')
    // Today's ring: the curated one of MUI 9, in the primary colour, which focus equals.
    const today = createTheme({ cssVariables: true, focusVisible: true }).focusVisible
    expect(theme.focusVisible).toMatchObject({
      outlineOffset: today && today.outlineOffset,
      boxShadow: today && today.boxShadow,
    })
    for (const mode of ['light', 'dark'] as const) {
      expect(defaultAppThemeTokens[mode].focus).toBe(createAppTheme(mode).palette.primary.main)
    }
  })

  it('weighs the headings and names the fonts of the tokens', () => {
    const tokens = poisonedTokens()
    const theme = createAppTheme('light', { tokens })
    const html = sheetOf(theme)

    for (const variant of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const) {
      expect(theme.typography[variant].fontWeight).toBe(700)
    }
    expect(html).toContain('--look-font-body:"OnestVariable","SegoeUI"')
    expect(html).toContain('--look-font-heading:"PlayfairDisplayVariable",Georgia')
    expect(html).toContain('--look-font-mono:"FiraCodeVariable",ui-monospace')
    expect(html).toContain('--look-chat-width:960px;')
    expect(html).toContain('--look-gap:32px;')
  })

  it('draws the cards of the shell with the rim and the shadow of the tokens', () => {
    const today = lookVariables(defaultAppThemeTokens)
    expect(today['--look-card-border']).toBe('var(--mui-palette-divider)')
    expect(today['--look-card-shadow']).toBe('0 0 0 0 transparent')

    const strong = lookVariables({ ...defaultAppThemeTokens, borders: 'strong', shadows: 'soft' })
    expect(strong['--look-card-border']).toBe('var(--mui-palette-brand-outline)')
    expect(strong['--look-card-shadow']).toContain('var(--mui-palette-brand-shadowSoft)')

    const bare = lookVariables({ ...defaultAppThemeTokens, borders: 'none', shadows: 'lifted' })
    expect(bare['--look-card-border']).toBe('transparent')
    expect(bare['--look-card-shadow']).toContain('var(--mui-palette-brand-shadowStrong)')

    const html = sheetOf(
      createAppTheme('light', { tokens: { ...defaultAppThemeTokens, borders: 'strong' } }),
    )
    expect(html).toContain('--look-card-border:var(--mui-palette-brand-outline);')
  })

  it('outlines fields, outlined buttons and toggles with MUI colours until the account sets one', () => {
    expect(lookVariables(defaultAppThemeTokens)['--look-control-outline']).toBe('initial')
    const own = {
      ...defaultAppThemeTokens,
      dark: { ...defaultAppThemeTokens.dark, outline: '#123456' },
    }
    expect(lookVariables(own)['--look-control-outline']).toBe('var(--mui-palette-brand-outline)')

    const theme = createAppTheme('light')
    type Override = (props: object) => { borderColor?: string }
    const overrides = theme.components ?? {}
    const field = (overrides.MuiOutlinedInput?.styleOverrides?.notchedOutline as Override)({
      theme,
    })
    // `initial` makes var() take the fallback: MUI's own rim of a field, button and toggle.
    expect(field.borderColor).toBe(
      `var(--look-control-outline, ${theme.alpha(theme.vars.palette.common.onBackground, 0.23)})`,
    )
    const outlined = overrides.MuiButton?.styleOverrides?.outlined as Override
    expect(outlined({ ownerState: { color: 'primary' }, theme }).borderColor).toBe(
      'var(--look-control-outline, var(--variant-outlinedBorder, currentColor))',
    )
    expect(outlined({ ownerState: { color: 'error' }, theme })).toEqual({})
    const toggle = overrides.MuiToggleButton?.styleOverrides?.root as Override
    expect(toggle({ theme }).borderColor).toBe(
      `var(--look-control-outline, ${theme.vars.palette.divider})`,
    )
  })

  it('gives the headings of pages the body font under Unbounded and the weight of the tokens', () => {
    const today = lookVariables(defaultAppThemeTokens)
    expect(today['--look-font-title']).toBe(today['--look-font-body'])
    expect(today['--look-heading-weight']).toBe('600')

    const own = lookVariables({
      ...defaultAppThemeTokens,
      fonts: { ...defaultAppThemeTokens.fonts, heading: 'lora' },
      headingWeight: 700,
    })
    expect(own['--look-font-title']).toBe(own['--look-font-heading'])
    expect(own['--look-heading-weight']).toBe('700')
  })

  it('strengthens hairline rims when the system asks for more contrast', () => {
    const html = sheetOf(createAppTheme('light'))
    expect(html).toContain(
      '@media(prefers-contrast:more){:root{--look-card-border:var(--mui-palette-brand-outline);}}',
    )
    const bare = sheetOf(
      createAppTheme('light', { tokens: { ...defaultAppThemeTokens, borders: 'none' } }),
    )
    expect(bare).not.toContain('prefers-contrast')
  })

  it('leaves the code text in the browser monospace under the platform code font', () => {
    expect(lookVariables(defaultAppThemeTokens)['--look-font-mono']).toBe('initial')
    expect(
      lookVariables({
        ...defaultAppThemeTokens,
        fonts: { ...defaultAppThemeTokens.fonts, mono: 'roboto-mono' },
      })['--look-font-mono'],
    ).toMatch(/^"Roboto Mono Variable"/)
  })

  it('writes --look-* only from checked tokens, even when called directly', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const tokens = { ...platformCopy(), radiusScale: '1);}body{x:url(//e)' } as unknown
    const variables = lookVariables(tokens as typeof defaultAppThemeTokens)

    expect(variables).toEqual(lookVariables(defaultAppThemeTokens))
    expect(JSON.stringify(variables)).not.toContain('url(')
    expect(error).toHaveBeenCalledWith('appearance_tokens_rejected at radiusScale')
    error.mockRestore()
  })

  it('scales the root font size only for larger text', () => {
    const larger = platformCopy()
    larger.textScale = 1.125

    expect(sheetOf(createAppTheme('light', { tokens: larger }))).toContain(
      'html{font-size:calc(100%*var(--look-text-scale));}',
    )
    expect(sheetOf(createAppTheme('light', { tokens: larger }))).toContain(
      '--look-text-scale:1.125;',
    )
    expect(sheetOf(createAppTheme('light'))).not.toContain('font-size:calc(')
  })

  it('checks the tokens first and paints the platform when they fail', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const tokens = blueTokens()
    tokens.light.accent = 'red;}</style><script>'

    const theme = createAppTheme('light', { tokens })

    expect(theme.palette.brand.accent).toBe(lower(brandColors.accent))
    expect(theme.palette.primary.main).toBe(lower(brandColors.accentText))
    expect(error).toHaveBeenCalledTimes(1)
    expect(String(error.mock.calls[0])).not.toContain('script')
    error.mockRestore()
  })

  it.each(['light', 'dark', 'system'] as const)(
    'declares the variables on another root for the locked surfaces, %s',
    (preference) => {
      const theme = createAppTheme(preference, { rootSelector: '[data-appearance-locked]' })
      const selectors = JSON.stringify(theme.generateStyleSheets())

      expect(selectors).toContain('"[data-appearance-locked]":{')
      expect(selectors).not.toContain(':root')
      expect(theme.rootSelector).toBe('[data-appearance-locked]')
    },
  )
})
