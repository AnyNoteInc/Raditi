import type { ReactNode } from 'react'

import { nbsp } from '@/lib/nbsp'

import shared from './landing.module.css'
import styles from './pricing.module.css'

export function PricingSection({ pricing }: { pricing: ReactNode }) {
  return (
    <section
      id="pricing"
      className={`${shared.pad} ${styles.section}`}
      aria-labelledby="pricing-title"
    >
      <div className={shared.wrap}>
        <div className={`${shared.intro} ${styles.heading}`} data-reveal>
          <div className={shared.eyebrow}>Тарифы</div>
          <h2 id="pricing-title">
            Выберите <em>свой&nbsp;ритм</em>
          </h2>
          <p>{nbsp('Сервис готовится к запуску. Оплату пока не принимаем.')}</p>
        </div>
        {pricing}
      </div>
    </section>
  )
}
