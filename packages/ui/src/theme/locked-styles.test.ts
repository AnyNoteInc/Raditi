// @vitest-environment node
import GlobalStyles from '@mui/material/GlobalStyles'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { declarationsOf, serverStylesheet, type Declaration } from './__fixtures__/stylesheet.ts'
import { poisonedTokens } from './__fixtures__/tokens.ts'
import { createAppTheme } from './create-app-theme.ts'
import { LOCKED_SELECTOR, lockedStyles } from './locked-styles.ts'
import { themePreferences } from './theme-preference.ts'

function lockedSheet(preference: (typeof themePreferences)[number]): Declaration[] {
  const html = renderToStaticMarkup(
    createElement(GlobalStyles, { styles: lockedStyles(preference) }),
  )
  const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
    .map((match) => match[1])
    .join('')
  return declarationsOf(css)
}

/** The variables a theme declares on the page, by where they apply: `:root` or the dark media. */
function variablesOf(declarations: Declaration[], root: string): Map<string, string> {
  const variables = new Map<string, string>()
  for (const [context, property, value] of declarations) {
    if (!property.startsWith('--') || property.startsWith('--raditi-')) continue
    const where = context.replace(root, 'ROOT')
    if (where !== 'ROOT' && where !== '@media (prefers-color-scheme: dark) > ROOT') continue
    variables.set(`${where} ‖ ${property}`, value)
  }
  return variables
}

describe.each(themePreferences)('the locked surfaces, %s', (preference) => {
  const user = variablesOf(
    declarationsOf(serverStylesheet(createAppTheme(preference, { tokens: poisonedTokens() }))),
    ':root',
  )
  const platform = variablesOf(
    declarationsOf(serverStylesheet(createAppTheme(preference))),
    ':root',
  )
  const locked = variablesOf(lockedSheet(preference), LOCKED_SELECTOR)

  it('declare again every variable an appearance sets, with the platform value', () => {
    expect(user.size).toBeGreaterThan(150)
    const missing = [...user.keys()].filter((key) => !locked.has(key))
    const wrong = [...locked].filter(([key, value]) => platform.get(key) !== value)

    expect(missing).toEqual([])
    expect(wrong).toEqual([])
  })

  it('leave no value of the appearance on a locked surface', () => {
    const values = [...locked.values()].join(' ')

    expect(values).not.toMatch(/#10[0-9a-f]{4}|rgba\(1, 2, 3|rgba\(4, 5, 6|Onest|Playfair|Fira/)
    expect(locked.get('ROOT ‖ --look-radius-scale')).toBe('1')
    expect(locked.get('ROOT ‖ --look-button-radius')).toBe('999px')
    expect(locked.get('ROOT ‖ --look-focus-width')).toBe('2px')
    expect(locked.get('ROOT ‖ --look-font-mono')).toBe('initial')
    expect(locked.get('ROOT ‖ --look-card-border')).toBe('var(--mui-palette-divider)')
    expect(locked.get('ROOT ‖ --look-card-shadow')).toBe('0 0 0 0 transparent')
    expect(locked.get('ROOT ‖ --mui-shape-borderRadius')).toBe('14px')
  })

  it('are declared on the attribute only, never on :root', () => {
    const contexts = new Set(lockedSheet(preference).map(([context]) => context))

    for (const context of contexts) {
      expect(context).toMatch(
        /^(?:@media \(prefers-color-scheme: dark\) > )?\[data-appearance-locked\]$/,
      )
    }
  })
})
