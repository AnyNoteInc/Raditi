import { freeModelRequestsPerDay } from '@repo/domain/llm/chat-model'
import Link from 'next/link'

import { formatCount } from '@/lib/count'
import { CHARGED_FOR_DONE_WORK, smallEditPrice } from '@/lib/credit-price'
import { FEATURED_PLAN_LABEL, featuredPlan } from '@/lib/featured-plan'
import { nbsp } from '@/lib/nbsp'
import { planDescription } from '@/lib/plan-description'
import { planWindowLimits } from '@/lib/plan-windows'
import { plural } from '@/lib/plural'
import { formatRubles } from '@/lib/rubles'

import { LandingIcon } from './landing-icons'
import { mainAction, mainActionNote } from './main-action'
import {
  planInWords,
  pluralCredits,
  type LandingPack,
  type LandingPlan,
  type LandingPricingData,
} from './pricing-data'
import shared from './landing.module.css'
import styles from './pricing.module.css'

/**
 * The note of the pack under the tariffs: what it gives and costs, what a small edit costs out
 * of it, and that its credits stay. «Дневным лимитом не ограничены» only while a tariff on sale
 * has a daily limit to be free of.
 */
function packNote(pack: LandingPack, plans: LandingPricingData['plans']): string {
  const smallEdit = smallEditPrice(pack.price, pack.credits, 'из пакета')
  const edit = smallEdit === null ? '' : ` ${smallEdit}.`
  const day = plans.some((plan) => plan.creditsPerDay !== null)
    ? ' и дневным лимитом не ограничены'
    : ''
  return `Кредитов не хватит? Можно будет докупить пакет — ${formatCount(pack.credits)} ${pluralCredits(pack.credits)} за ${formatRubles(pack.price)} ₽.${edit} Кредиты из пакета не сгорают${day}.`
}

function FreePlan({ isGuest }: { isGuest: boolean }) {
  const action = mainAction(isGuest)
  return (
    <div className={styles.free}>
      <svg
        aria-hidden="true"
        width="32"
        height="32"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="3" y="8" width="18" height="4" rx="1" />
        <path d="M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8M12 8v13M12 8H8a2.5 2.5 0 1 1 2.3-3.5L12 8l1.7-3.5A2.5 2.5 0 1 1 16 8h-4" />
      </svg>
      <strong>0&nbsp;₽</strong>
      <p>
        {nbsp(
          `До ${freeModelRequestsPerDay} запросов в день на бесплатной модели и одна страница по ссылке.`,
        )}
      </p>
      <Link className={`${shared.action} ${styles.start}`} href={action.href}>
        {action.label}
        <LandingIcon
          name="arrow-right"
          size={22}
          strokeWidth={1.8}
          linecap="round"
          linejoin="round"
        />
      </Link>
      <p className={styles.note}>{nbsp(mainActionNote(isGuest))}</p>
    </div>
  )
}

function PlanRow({ plan, featured }: { plan: LandingPlan; featured: boolean }) {
  const features = [
    `${formatCount(plan.creditsPerMonth)} ${planInWords(plan.creditsPerMonth, plan.creditsPerDay)}`,
    smallEditPrice(plan.price, plan.creditsPerMonth),
    planWindowLimits(plan.creditsPer5h, plan.creditsPerWeek),
  ]
  if (plan.pageSites != null && plan.pageSites > 0) {
    features.push(
      plan.pageSites === 1
        ? 'Один сайт из страниц'
        : `До ${plan.pageSites} ${plural(plan.pageSites, 'сайта', 'сайтов', 'сайтов')} из страниц`,
    )
  }
  if (plan.pageCustomNames) features.push('Своё имя сайта страниц')

  return (
    <article className={`${styles.plan} ${featured ? styles.featured : ''}`}>
      <div>
        <div className={styles.planHeading}>
          <h3>{plan.name}</h3>
          {featured && <span>{nbsp(FEATURED_PLAN_LABEL)}</span>}
        </div>
        <p className={styles.description}>{nbsp(planDescription(plan.slug))}</p>
      </div>
      <div className={styles.price}>
        {formatRubles(plan.price)}&nbsp;₽ <small>/ мес.</small>
      </div>
      <ul className={styles.features}>
        {features.map(
          (feature) =>
            feature && (
              <li key={feature}>
                <LandingIcon
                  name="check"
                  size={17}
                  strokeWidth={2}
                  linecap="round"
                  linejoin="round"
                />
                {nbsp(feature)}
              </li>
            ),
        )}
      </ul>
    </article>
  )
}

export function Pricing({
  plans,
  pack,
  isGuest = true,
}: LandingPricingData & { isGuest?: boolean }) {
  const featured = featuredPlan(plans)
  if (plans.length === 0) {
    return (
      <>
        <div className={styles.unavailable}>
          <p>Сейчас не удалось загрузить тарифы.</p>
          <p>
            Обновите страницу чуть позже.{' '}
            {nbsp(
              isGuest
                ? 'Оставить заявку можно уже сейчас.'
                : 'Перейти к чатам можно по ссылке ниже.',
            )}
          </p>
        </div>
        <FreePlan isGuest={isGuest} />
      </>
    )
  }

  return (
    <div data-reveal>
      <FreePlan isGuest={isGuest} />
      {plans.map((plan) => (
        <PlanRow key={plan.slug} plan={plan} featured={plan === featured} />
      ))}
      <details className={styles.notes} suppressHydrationWarning>
        <summary>
          Как считаются кредиты?
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </summary>
        <p>
          {nbsp(
            'В каждый тариф входят поиск в интернете, браузер помощника, письма, документы, таблицы и страницы по ссылке.',
          )}
        </p>
        <p>{nbsp(CHARGED_FOR_DONE_WORK)}</p>
        {pack && <p>{nbsp(packNote(pack, plans))}</p>}
        <p>Цены в&nbsp;рублях.</p>
      </details>
    </div>
  )
}
