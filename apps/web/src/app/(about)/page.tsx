import '@fontsource-variable/lora'
import '@fontsource-variable/lora/wght-italic.css'

import { signupGiftCredits } from '@repo/domain/billing/credit-numbers'
import type { Metadata, Viewport } from 'next'

import { Landing, questions } from '@/components/landing/landing'
import { landingSchema, schemaJson } from '@/components/landing/landing-schema'
import { Pricing } from '@/components/landing/pricing'
import { env } from '@/env'
import { getLandingPlans } from '@/server/landing-plans'
import { getLandingViewer } from '@/server/landing-viewer'

const TITLE = 'Радити — ИИ-помощник для малого бизнеса'
const DESCRIPTION = `Радити — ИИ-помощник на каждый день: найдёт и сравнит в своём браузере, соберёт таблицу, опубликует страницу, поможет с ВКонтакте и задачами по расписанию. ${signupGiftCredits} кредитов в подарок.`

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    locale: 'ru_RU',
    siteName: 'Радити',
    url: '/',
    title: TITLE,
    description: DESCRIPTION,
  },
}

export const viewport: Viewport = { themeColor: '#f8f9f3' }

export default async function HomePage() {
  // The plans come with the page, not after it: an anchor of the address stands where the
  // browser put it, and the plans are there without scripts. Neither lookup rejects, and each
  // answers within three seconds; the plans are kept in memory for a minute.
  const [viewer, plans] = await Promise.all([getLandingViewer(), getLandingPlans()])
  const schema = landingSchema({
    origin: new URL(env.web().appUrl).origin,
    description: DESCRIPTION,
    plans: plans.plans,
    questions,
  })
  return (
    <>
      {/* For the search engines: the same facts the page shows, in the words of schema.org. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: schemaJson(schema) }} />
      <Landing
        viewer={viewer}
        pricing={<Pricing {...plans} isGuest={viewer.status === 'guest'} />}
        captchaSiteKey={env.auth().captcha?.clientKey}
      />
    </>
  )
}
