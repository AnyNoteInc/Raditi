import { typicalTaskCredits } from '@repo/domain/billing/credit-numbers'
import { freeModelRequestsPerDay } from '@repo/domain/llm/chat-model'
import Image from 'next/image'
import Link from 'next/link'
import type { ReactNode } from 'react'

import { PublicFooter } from '@/components/public/public-footer'
import { CHARGED_FOR_DONE_WORK } from '@/lib/credit-price'
import { nbsp } from '@/lib/nbsp'
import type { LandingViewer } from '@/server/landing-viewer'

import { DayAutopilot } from './day-autopilot'
import { DayFeatures } from './day-features'
import { DayNotification } from './day-notification'
import { DayStudio } from './day-studio'
import { LandingHeader } from './landing-header'
import { LandingIcon } from './landing-icons'
import { LandingLead } from './landing-lead'
import { LandingMotion } from './landing-motion'
import styles from './landing.module.css'
import { mainAction } from './main-action'
import { typicalCreditsInWords } from './pricing-data'
import { PricingSection } from './pricing-section'

// Both the visible answers and the FAQPage metadata use this list.
export const questions = [
  {
    question: 'Что можно поручить Радити?',
    answer:
      'Попросите сравнить цены, найти сроки в договоре, собрать коммерческое предложение, написать письмо или создать страницу. Если данных не хватит, Радити задаст вопрос в чате.',
  },
  {
    question: 'Нужно ли что-то устанавливать?',
    answer: 'Достаточно браузера или Telegram. Радити работает без установки приложения и без VPN.',
  },
  {
    question: 'Сколько стоит одна задача?',
    answer: `На бесплатной модели доступно до ${freeModelRequestsPerDay} запросов в день и одна опубликованная страница. На старших моделях небольшая задача обычно стоит ${typicalCreditsInWords(typicalTaskCredits.small)}, а документ, таблица или страница — ${typicalCreditsInWords(typicalTaskCredits.block)}. ${CHARGED_FOR_DONE_WORK}`,
  },
  {
    question: 'Может ли помощник опубликовать пост без меня?',
    answer:
      'Для публикации постов и ответов во ВКонтакте нужно ваше подтверждение. Отмена просьбы в чате не отменяет действия, которые уже выполнены на стороннем сайте.',
  },
  {
    question: 'Где хранятся мои данные?',
    answer:
      'Для хранилищ платформы предусмотрено размещение в России. Модель GLM провайдера Z.ai обрабатывает задания за рубежом. Переданные копии могут храниться по условиям провайдера. Подробнее — в документах сервиса.',
  },
]

function DayHero({ isGuest }: { isGuest: boolean }) {
  const action = mainAction(isGuest)
  return (
    <section className={`${styles.wrap} ${styles.hero}`} aria-labelledby="hero-title">
      <div className={styles.heroText}>
        <p className={styles.eyebrow}>ИИ-помощник для малого бизнеса</p>
        <h1 id="hero-title">
          <span>Больше</span> <span>времени</span>{' '}
          <span>
            <em>на своё дело</em>
          </span>
        </h1>
        <p className={styles.standfirst}>
          {nbsp(
            'Пока вы встречаете гостей, Радити сверит прайсы, обновит меню и подготовит ответы на отзывы. Просто напишите в чат.',
          )}
        </p>
        <div className={styles.heroActions}>
          <Link href={action.href} className={styles.action}>
            {isGuest ? 'Попробовать бесплатно' : action.label}
            <LandingIcon name="arrow-right" size={22} strokeWidth={1.8} linecap="round" />
          </Link>
          <a className={styles.tour} href="#autopilot">
            Как работает расписание
            <LandingIcon name="arrow-up" size={18} strokeWidth={1.8} linecap="round" />
          </a>
        </div>
        <p className={styles.fine}>
          {nbsp(`До ${freeModelRequestsPerDay} запросов в день бесплатно. Без карты.`)}
        </p>
      </div>
      <figure className={styles.figure}>
        <Image
          src="/cafe-owner.webp"
          alt="Владелица кофейни читает сообщение на телефоне"
          fill
          sizes="(max-width: 745px) min(89vw, 475px), (max-width: 1420px) 44vw, 605px"
          loading="eager"
          fetchPriority="high"
        />
        <DayNotification />
        <small>Пример · Кофейня «Крошка»</small>
      </figure>
    </section>
  )
}

function DayQuestions() {
  return (
    <section id="faq" className={styles.pad} aria-labelledby="faq-title">
      <div className={`${styles.wrap} ${styles.faq}`}>
        <div className={styles.intro} data-reveal>
          <div className={styles.eyebrow}>О сервисе</div>
          <h2 id="faq-title">
            Частые <em>вопросы</em>
          </h2>
        </div>
        <div className={styles.answers} data-reveal>
          {questions.map(({ question, answer }, index) => (
            <details key={question} open={index === 0} suppressHydrationWarning>
              <summary>
                {nbsp(question)}
                <span aria-hidden="true" />
              </summary>
              <p>{nbsp(answer)}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}

export function Landing({
  pricing,
  viewer,
  captchaSiteKey,
}: {
  pricing: ReactNode
  viewer: LandingViewer
  captchaSiteKey?: string
}) {
  const isGuest = viewer.status === 'guest'
  return (
    <div className={styles.page} id="top">
      <LandingMotion />
      <a href="#main-content" className={styles.skip}>
        Перейти к содержанию
      </a>
      <LandingHeader viewer={viewer} />
      <main id="main-content">
        <DayHero isGuest={isGuest} />
        <DayAutopilot />
        <DayStudio />
        <DayFeatures />
        <PricingSection pricing={pricing} />
        <DayQuestions />
        <LandingLead captchaSiteKey={captchaSiteKey} isGuest={isGuest} />
      </main>
      <PublicFooter isGuest={isGuest} />
    </div>
  )
}
