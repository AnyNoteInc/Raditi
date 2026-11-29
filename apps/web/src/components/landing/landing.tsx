import {
  giftTaskCounts,
  signupGiftCredits,
  typicalTaskCredits,
} from '@repo/domain/billing/credit-numbers'
import Link from 'next/link'
import type { ReactNode } from 'react'

import { PublicFooter } from '@/components/public/public-footer'
import { CHARGED_FOR_DONE_WORK } from '@/lib/credit-price'
import { nbsp } from '@/lib/nbsp'
import type { LandingViewer } from '@/server/landing-viewer'

import { LandingHeader } from './landing-header'
import { LandingExamples } from './landing-examples'
import { HeroStudio } from './landing-hero'
import { LandingIcon } from './landing-icons'
import { LandingLead } from './landing-lead'
import { LandingMotion } from './landing-motion'
import { PowerShowcase } from './landing-power'
import { mainAction, PLAN_LATER } from './main-action'
import { pluralCredits, typicalCreditsInWords } from './pricing-data'
import styles from './landing.module.css'

// The arrows of the buttons and links: the size and stroke they had before the icons were gathered.
const arrow = { size: 20, strokeWidth: 1.7, linecap: 'round', linejoin: 'round' } as const

// «Всё на виду и под вашим контролем»: what the chat lets the client see and stop, and what Радити
// never does without being asked. Each fact is a thing the chat does today.
const control = [
  {
    title: 'Каждый шаг — в чате',
    text: 'Видно, что Радити ищет, читает и пишет. Его браузер можно открыть и посмотреть своими глазами.',
  },
  {
    title: 'Остановить и вернуть',
    text: 'Работу можно остановить в любой момент, а последнюю просьбу — отменить: разговор вернётся к тому, что было до неё.',
  },
  {
    title: 'Без вашей просьбы — ничего лишнего',
    text: 'Платить, удалять, вводить пароли и что-то менять на чужих сайтах Радити без вашей явной просьбы не станет.',
  },
]

// The order follows the visitor: what can I ask, does it suit me, what does it cost, what if it
// goes wrong, where the data lives. The page and the FAQPage markup of the search engines read this
// one list.
export const questions = [
  {
    question: 'Что умеет Радити?',
    answer:
      'Ищет в интернете и открывает сайты в своём браузере, читает ваши файлы, пишет письма, посты и документы, собирает таблицы и публикует страницы по ссылке. Пишите в чат обычными словами — если чего-то не хватит, Радити переспросит.',
  },
  {
    question: 'Нужно что-то устанавливать?',
    answer:
      'Нет. Радити работает в браузере и в Telegram: зарегистрируйтесь и напишите первую задачу.',
  },
  {
    // What the two commonest kinds of request cost: estimates of the credits model, so the answer
    // says «обычно»; the numbers are constants of the domain. The rule of the charge is the
    // sentence of the tariffs, word for word (Ц14).
    question: 'Сколько стоит одна задача?',
    answer: `Работу мы считаем в кредитах. Короткий ответ или небольшой текст — обычно ${typicalCreditsInWords(typicalTaskCredits.small)}, документ, таблица или страница — ${typicalCreditsInWords(typicalTaskCredits.block, false)}. Сколько это в рублях, написано в карточке каждого тарифа. ${CHARGED_FOR_DONE_WORK}`,
  },
  {
    question: 'А если результат не понравится?',
    answer:
      'Скажите, что поправить — Радити доработает. Последнюю просьбу можно отменить в чате, и разговор вернётся к тому, что было до неё.',
  },
  {
    question: 'Где будут храниться данные?',
    answer:
      'Для хранилищ платформы предусмотрено размещение в России. Задания обрабатывает модель GLM провайдера Z.ai за рубежом; переданные ему копии могут храниться по условиям этого провайдера. Условия обработки данных описаны в документах сервиса.',
  },
]

// A hyphen or a slash lets the browser break the line inside a name, and so does a dash between
// the figures of a range: «15–» would end a line and «25» start the next.
const UNBREAKABLE = /(pages\.raditi\.ru|\d+–\d+)/

/** Readable text with non-breaking spaces and with the names and ranges kept in one piece. */
function readable(text: string): ReactNode {
  return nbsp(text)
    .split(UNBREAKABLE)
    .map((part, index) =>
      // The split puts the names and the ranges at the odd places.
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
  // What stands under the main action. The gift is the one of the sign-up, so only a guest reads
  // of it; the tariff is chosen later by everyone.
  const terms = isGuest
    ? `${signupGiftCredits} ${pluralCredits(signupGiftCredits)} в подарок — хватит примерно на ${giftTaskCounts(signupGiftCredits).small} небольших задач. ${PLAN_LATER}`
    : 'В браузере и в Telegram, без установки.'
  return (
    <div className={styles.page} id="top">
      {/* Tells the elements marked with `data-reveal` when they come into the window. */}
      <LandingMotion />
      <a href="#main-content" className={styles.skip}>
        Перейти к содержанию
      </a>
      <LandingHeader viewer={viewer} />
      <main id="main-content">
        {/* F★ «Тихая мощь» (docs/plan/103): the promise, a line of a request with its examples,
            the work and its result in one card, one action. */}
        <section className={styles.hero} aria-labelledby="hero-title">
          <p className={styles.eyebrow}>
            <i aria-hidden="true" />
            {nbsp('ИИ-помощник на каждый день · в браузере и в Telegram · без установки')}
          </p>
          <h1 id="hero-title" className={styles.heroTitle}>
            <span>{nbsp('Напишите обычными словами.')}</span>{' '}
            <span>
              <em>Радити сделает.</em>
            </span>
          </h1>
          <p className={styles.heroLead}>
            {nbsp(
              'Сравнить цены в интернете, разобрать договор, написать письмо, собрать таблицу из счетов или опубликовать страницу по ссылке — в одном спокойном окне.',
            )}
          </p>
          <HeroStudio />
          <div className={styles.heroActions}>
            <Link href={action.href} className={styles.primaryButton}>
              {action.label} <LandingIcon name="arrow-right" {...arrow} />
            </Link>
            <p className={styles.heroTerms}>{nbsp(terms)}</p>
          </div>
        </section>

        <section
          id="power"
          className={`${styles.band} ${styles.bandAlt}`}
          aria-labelledby="power-title"
        >
          <div className={styles.section}>
            <PowerShowcase
              heading={
                <div className={styles.powerHeading} data-reveal>
                  <h2 id="power-title">Просто снаружи. Мощно внутри.</h2>
                  <p>{nbsp('По одной возможности за раз — без перегруза и сложных панелей.')}</p>
                </div>
              }
            />
          </div>
        </section>

        <section id="examples" className={styles.band} aria-labelledby="examples-title">
          <div className={styles.section}>
            <div className={styles.sectionHeading} data-reveal>
              <h2 id="examples-title">{nbsp('Один пример — одно понятное действие')}</h2>
              <p>
                {nbsp(
                  'Написали обычную просьбу — и получили законченный результат, готовый к работе.',
                )}
              </p>
            </div>
            <LandingExamples />
          </div>
        </section>

        <section
          id="how"
          className={`${styles.band} ${styles.bandAlt}`}
          aria-labelledby="how-title"
        >
          <div className={styles.section}>
            <div className={styles.sectionHeading} data-reveal>
              <h2 id="how-title">{nbsp('Всё на виду и под вашим контролем')}</h2>
              <p>
                {nbsp('Никаких скрытых действий: вы видите каждый шаг и решаете, что оставить.')}
              </p>
            </div>
            <ol className={styles.trust} role="list">
              {control.map(({ title, text }, index) => (
                <li key={title} className={styles.trustCard}>
                  <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                  <h3>{nbsp(title)}</h3>
                  <p>{nbsp(text)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="pricing" className={styles.band} aria-labelledby="pricing-title">
          <div className={styles.section}>
            <div className={styles.sectionHeading} data-reveal>
              <h2 id="pricing-title">Понятные тарифы</h2>
              <p className={styles.sectionNote}>
                {nbsp('Оплату пока не принимаем: сервис готовится к запуску.')}
              </p>
            </div>
            {pricing}
          </div>
        </section>

        <LandingLead captchaSiteKey={captchaSiteKey} isGuest={isGuest} />

        <section id="faq" className={styles.band} aria-labelledby="faq-title">
          <div className={`${styles.section} ${styles.faqSection}`}>
            <div className={styles.sectionHeading} data-reveal>
              <h2 id="faq-title">Частые вопросы</h2>
            </div>
            <div className={styles.questions}>
              {questions.map(({ question, answer }) => (
                // Until React takes the page over, `open` belongs to the browser: a link to a text
                // of an answer, a search on the page or an early press opens the question, and the
                // server could not know. React leaves the attribute as it is; this keeps it from
                // reporting the difference.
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
