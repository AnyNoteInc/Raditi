import type { Metadata, Viewport } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'

import { AppearanceBridge } from '@/components/appearance/appearance-bridge'
import { SharedLinkWaiting } from '@/components/artifacts/shared-link-waiting'
import { ServiceUnavailable } from '@/components/layout/service-unavailable'
import { CabinetBrowserBridge } from '@/components/notifications/cabinet-browser-bridge'
import { hasRequiredConsents, requireSession, UNAVAILABLE } from '@/lib/access'
import { firstPaintAppearance, themeColorsOf } from '@/server/appearance-first-paint'
import { SHARE_COOKIE } from '@/server/artifact-share'
import { TRPCReactProvider } from '@/trpc/client'

import { UiProviders } from '../ui-providers'

// The fonts of the look, only in the cabinet (docs/plan/109-appearance.md, §A.7).
import './appearance-fonts.css'

export const metadata: Metadata = { robots: { index: false } }

/**
 * The address bar in the ground of the account's look (docs/plan/109-appearance.md, §E.5): one
 * colour for a scheme kept on the account, one per scheme otherwise. The platform's look names
 * none, as before. The read is the one the first paint makes (React cache).
 */
export async function generateViewport(): Promise<Viewport> {
  const look = await firstPaintAppearance()
  const colors = themeColorsOf(look)
  if (!look || !colors) return {}
  if (look.scheme === 'light' || look.scheme === 'dark') return { themeColor: colors[look.scheme] }
  return {
    themeColor: [
      { media: '(prefers-color-scheme: light)', color: colors.light },
      { media: '(prefers-color-scheme: dark)', color: colors.dark },
    ],
  }
}

/**
 * The cabinet: a session and the current editions of the required documents. The bridge listens
 * for the service worker and remembers the zone of the browser (docs/plan/82, Зп12, Зп41); the
 * appearance bridge keeps the account's look in step (docs/plan/109-appearance.md, §C.5).
 */
export default function ProtectedLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <UiProviders appearance>
      <Cabinet>{children}</Cabinet>
    </UiProviders>
  )
}

async function Cabinet({ children }: Readonly<{ children: ReactNode }>) {
  const session = await requireSession()
  if (session === UNAVAILABLE) return <ServiceUnavailable />
  const consents = await hasRequiredConsents()
  if (consents === UNAVAILABLE) return <ServiceUnavailable />
  if (!consents) redirect('/onboarding/consents')
  // A link opened before the sign-in waits in its cookie (plan 88, Ар33): the way back to /a.
  const sharedWaiting = (await cookies()).has(SHARE_COOKIE)
  const look = await firstPaintAppearance()

  return (
    <TRPCReactProvider userId={session.user.id}>
      <CabinetBrowserBridge userId={session.user.id} />
      <AppearanceBridge userId={session.user.id} safe={look?.safe ?? false} />
      {sharedWaiting ? <SharedLinkWaiting /> : null}
      {children}
    </TRPCReactProvider>
  )
}
