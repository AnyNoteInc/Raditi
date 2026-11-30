import { THEME_COOKIE } from '@repo/ui/theme'
import { cookies } from 'next/headers'
import type { ReactNode } from 'react'

import { firstPaintAppearance, themePreferenceOf } from '@/server/appearance-first-paint'

import { Providers } from './providers'

/**
 * MUI and its theme for the routes drawn with it — the cabinet, the sign-in, the onboarding, the
 * legal pages, the pages of an error (docs/plan/96-review-fixes.md, P33.2). The landing is drawn
 * with CSS modules and goes without them. The colour mode comes from the `theme` cookie, so the
 * first paint is already right.
 *
 * `appearance` — only the cabinet, `(protected)`: the account's look is read for the first paint
 * (docs/plan/109-appearance.md, §E.5), and a scheme kept on the account wins over the cookie. Every
 * other caller paints the platform's look (И9).
 */
export async function UiProviders({
  children,
  appearance = false,
}: Readonly<{
  children: ReactNode
  appearance?: boolean
}>) {
  const themeCookie = (await cookies()).get(THEME_COOKIE)?.value
  const look = appearance ? await firstPaintAppearance() : null
  const themePreference = themePreferenceOf(look, themeCookie)
  return (
    <Providers
      themePreference={themePreference}
      appearance={look && !look.safe ? { version: look.version, tokens: look.tokens } : null}
    >
      {children}
    </Providers>
  )
}
