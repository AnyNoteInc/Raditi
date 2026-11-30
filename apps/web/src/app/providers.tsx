'use client'

import { UiProvider, type UiAppearance } from '@repo/ui/providers'
import type { ThemePreference } from '@repo/ui/theme'
import NextLink from 'next/link'
import type { ReactNode } from 'react'

/**
 * Client-side providers for every page: MUI theme with next/link for links and buttons, and the
 * account's look in the cabinet (docs/plan/109-appearance.md; null elsewhere).
 */
export function Providers({
  themePreference,
  appearance = null,
  children,
}: {
  themePreference: ThemePreference
  appearance?: UiAppearance | null
  children: ReactNode
}) {
  return (
    <UiProvider themePreference={themePreference} appearance={appearance} linkComponent={NextLink}>
      {children}
    </UiProvider>
  )
}
