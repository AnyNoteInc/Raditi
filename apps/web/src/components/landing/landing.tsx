import {
  giftTaskCounts,
  signupGiftCredits,
  typicalTaskCredits,
} from '@repo/domain/billing/credit-numbers'
import type { ReactNode } from 'react'

import { PublicFooter } from '@/components/public/public-footer'
import { CHARGED_FOR_DONE_WORK } from '@/lib/credit-price'
import { nbsp } from '@/lib/nbsp'
import type { LandingViewer } from '@/server/landing-viewer'

import { LandingHeader } from './landing-header'
import { LandingLead } from './landing-lead'
import { LandingMotion } from './landing-motion'
import { arsenalCards } from './landing-story'
import { mainAction, PLAN_LATER } from './main-action'
import { MonolithAutopilot } from './monolith-autopilot'
import { MonolithStudio } from './monolith-studio'
import { pluralCredits, typicalCreditsInWords } from './pricing-data'
import styles from './landing.module.css'
import monolith from './monolith.module.css'

// The order follows the visitor: what can I ask, does it suit me, what does it cost, what if it
// goes wrong, where the data lives. The page and the FAQPage markup of the search engines read this
// one list.
export const questions = [
  {
    question: 'Что умеет Радити?',
    answer:
      'Ищет в интернете и открывает сайты в своём браузере, читает ваши файлы, пишет письма, посты для ВКонтакте и документы, собирает таблицы, запускает задачи по расписанию и публикует страницы по ссылке. Пишите в чат обычными словами — если чего-то не хватит, Радити переспросит.',
  },
  {
    question: 'Нужно что-то устанавливать или включать VPN?',
    answer:
      'Нет. Радити работает в обычном браузере и в Telegram без установки и без VPN: зарегистрируйтесь и напишите первую задачу.',
  },
  {
    question: 'Сколько стоит одна задача?',
    answer: `На бесплатной модели доступно до 20 запросов в день и одна страница по ссылке. На старших моделях работу мы считаем в кредитах: короткий ответ или небольшой текст — обычно ${typicalCreditsInWords(typicalTaskCredits.small)}, документ, таблица или страница — ${typicalCreditsInWords(typicalTaskCredits.block, false)}. Сколько это в рублях, написано в карточке каждого тарифа. ${CHARGED_FOR_DONE_WORK}`,
  },
  {
    question: 'Может ли Радити сам что-то оплатить или опубликовать?',
    answer:
      'Нет. Пост в ВКонтакте, ответ на комментарий, оплата или удаление — только по вашему явному нажатию. Последнюю просьбу можно отменить в чате, и разговор вернётся к тому, что было до неё.',
  },
  {
    question: 'Где будут храниться данные?',
    answer:
      'Для хранилищ платформы предусмотрено размещение в России. Задания обрабатывает модель GLM провайдера Z.ai за рубежом; переданные ему копии могут храниться по условиям этого провайдера. Условия обработки данных описаны в документах сервиса.',
  },
]

const UNBREAKABLE = /(pages\.raditi\.ru|\d+–\d+|SKILL\.md)/

function readable(text: string): ReactNode {
  return nbsp(text)
    .split(UNBREAKABLE)
    .map((part, index) =>
      index % 2 === 1 ? (
        <span key={index} className={styles.nowrap}>
          {part}
        </span>
      ) : (
        part
      ),
    )
}

export function Landing({
  pricing,
  viewer,
  captchaSiteKey,
}: {
  pricing: ReactNode
  viewer: LandingViewer
  /** SMARTCAPTCHA_CLIENT_KEY for the form of a lead; none in local development and tests. */
  captchaSiteKey?: string
}) {
  const isGuest = viewer.status === 'guest'
  const action = mainAction(isGuest)
  const terms = isGuest
    ? `${signupGiftCredits} ${pluralCredits(signupGiftCredits)} в подарок — хватит примерно на ${giftTaskCounts(signupGiftCredits).small} небольших задач. ${PLAN_LATER}`
    : 'В браузере, Telegram и ВКонтакте — без установки.'
  const telemetryRight = isGuest
    ? `СТАРТ: 0 ₽ · 20 ЗАПРОСОВ/ДЕНЬ + ${signupGiftCredits} КРЕДИТОВ В ПОДАРОК`
    : 'ВЕБ + TELEGRAM + ВКОНТАКТЕ + ПОЧТА'

  return (
    <div className={styles.page} id="top">
      <LandingMotion />
      <a href="#main-content" className={styles.skip}>
        Перейти к содержанию
      </a>
      <LandingHeader viewer={viewer} />

      <main id="main-content">
        <MonolithStudio action={action} telemetryRight={telemetryRight} terms={terms} />

        <MonolithAutopilot />

        {/* SECTION 03: ARSENAL */}
        <section id="stack" className={monolith.arsenalBand} aria-labelledby="stack-title">
          <div className={monolith.sectionInner}>
            <div className={monolith.sectionHead} data-reveal>
              <p className={monolith.kicker}>{nbsp('03 / АРСЕНАЛ ПЛАТФОРМЫ')}</p>
              <h2 id="stack-title" className={monolith.sectionTitle}>
                {nbsp('Всё в одном окне — без VPN и установки.')}
              </h2>
            </div>

            <div className={monolith.arsenalGrid}>
              {arsenalCards.map((card) => (
                <article key={card.kicker} className={monolith.arsenalCard}>
                  <div>
                    <p className={monolith.arsenalKicker}>{card.kicker}</p>
                    <h3 className={monolith.arsenalTitle}>{nbsp(card.title)}</h3>
                    <p className={monolith.arsenalText}>{readable(card.text)}</p>
                  </div>
                  <div className={monolith.tagList}>
                    {card.tags.map((tag) => (
                      <span key={tag} className={monolith.tag}>
                        {tag}
                      </span>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* SECTION 04: HIGH-CONTRAST PRICING ON WARM PAPER */}
        <section id="pricing" className={styles.pricingBand} aria-labelledby="pricing-title">
          <div className={styles.section}>
            <div className={styles.pricingHead} data-reveal>
              <div>
                <p className={styles.pricingKicker}>{nbsp('04 / ЧЕСТНАЯ ЭКОНОМИКА')}</p>
                <h2 id="pricing-title">{nbsp('Понятные тарифы')}</h2>
              </div>
              <p className={styles.pricingNote}>
                {nbsp('Оплату пока не принимаем: сервис готовится к запуску.')}
              </p>
            </div>

            <div className={styles.freeStrip}>
              <div>
                <span className={styles.freeBadge}>БЕСПЛАТНЫЙ СТАРТ · 0 ₽</span>
                <h3 className={styles.freeTitle}>{nbsp('Попробуйте без карты и обязательств')}</h3>
                <p className={styles.freeText}>
                  {nbsp(
                    isGuest
                      ? `До 20 запросов в день на бесплатной модели, одна опубликованная страница по ссылке и ${signupGiftCredits} кредитов в подарок на старшие модели.`
                      : 'До 20 запросов в день на бесплатной модели и одна опубликованная страница по ссылке доступны всегда.',
                  )}
                </p>
              </div>
              <div className={styles.freeMetrics}>
                <span>20 ЗАПРОСОВ / ДЕНЬ</span>
                <span>1 САЙТ ПО ССЫЛКЕ</span>
              </div>
            </div>

            {pricing}
          </div>
        </section>

        {/* SECTION 05: LEAD FORM */}
        <LandingLead captchaSiteKey={captchaSiteKey} isGuest={isGuest} />

        {/* SECTION 06: HONEST FAQ ON DARK ESPRESSO */}
        <section id="faq" className={styles.faqBand} aria-labelledby="faq-title">
          <div className={`${styles.section} ${styles.faqSection}`}>
            <div className={styles.faqHead} data-reveal>
              <p className={monolith.kicker}>{nbsp('05 / ЧЕСТНЫЕ ОТВЕТЫ')}</p>
              <h2 id="faq-title">{nbsp('Частые вопросы')}</h2>
            </div>

            <div className={styles.questions}>
              {questions.map(({ question, answer }) => (
                <details key={question} className={styles.question} suppressHydrationWarning>
                  <summary>
                    {nbsp(question)}
                    <span aria-hidden="true" />
                  </summary>
                  <p>{readable(answer)}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <PublicFooter isGuest={isGuest} />
    </div>
  )
}
