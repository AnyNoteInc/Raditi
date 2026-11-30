import type { CSSObject } from '@mui/material/styles'

import { defaultAppThemeTokens } from './app-theme-tokens.ts'
import { createAppTheme, lookVariables } from './create-app-theme.ts'
import type { ThemePreference } from './theme-preference.ts'

/**
 * A surface that keeps the platform's look under any appearance (plan 109, Оф8): confirmations,
 * payments, consents, the cookie banner, the controls that switch an appearance off.
 */
export const LOCKED_ATTRIBUTE = 'data-appearance-locked'
export const LOCKED_SELECTOR = `[${LOCKED_ATTRIBUTE}]`

/**
 * The platform theme's variables declared on every locked surface: the whole MUI set, `brand`
 * included, and the default `--look-*`. A declaration on the element itself wins over the value
 * it would inherit from `:root`, whatever the layers. Built from the scheme in effect, so a locked
 * surface follows light and dark like the rest of the page.
 */
export function lockedStyles(preference: ThemePreference): CSSObject[] {
  const platform = createAppTheme(preference, { rootSelector: LOCKED_SELECTOR })
  return [
    ...(platform.generateStyleSheets() as CSSObject[]),
    { [LOCKED_SELECTOR]: lookVariables(defaultAppThemeTokens) },
  ]
}
