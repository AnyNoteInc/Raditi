import type { Metadata } from 'next'
import { cookies } from 'next/headers'

import { AppearancePage } from '@/components/appearance/appearance-page'
import { ServiceUnavailable } from '@/components/layout/service-unavailable'
import { requireSession, UNAVAILABLE } from '@/lib/access'
import { APPEARANCE_SAFE_COOKIE } from '@/lib/appearance/safe-mode'

export const metadata: Metadata = { title: 'Оформление' }

/** «Настройки → Оформление» (docs/plan/109-appearance.md, §E.7). */
export default async function AppearanceSettingsPage() {
  const session = await requireSession()
  if (session === UNAVAILABLE) return <ServiceUnavailable />
  // The safe mode only ever switches the look off: any value but «1» is no safe mode.
  const safe = (await cookies()).get(APPEARANCE_SAFE_COOKIE)?.value === '1'
  return <AppearancePage userId={session.user.id} safe={safe} />
}
