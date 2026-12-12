'use client'

import { BrandSymbol } from '@repo/ui/brand-symbol'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { LandingIcon } from './landing-icons'
import type { ScenarioId } from './landing-story'
import styles from './landing.module.css'

const notices = [
  {
    time: '08:00',
    text: (
      <>
        Сравнил три прайса. За 10 кг зерна можно заплатить на&nbsp;
        <b>1&nbsp;500&nbsp;₽&nbsp;меньше</b>.
      </>
    ),
    label: 'Посмотреть расчёт',
    preset: 'compare',
  },
  {
    time: '11:30',
    text: (
      <>
        <b>Пост про раф готов.</b> Посмотрите текст перед публикацией.
      </>
    ),
    label: 'Прочитать пост',
    preset: 'vk',
  },
  {
    time: '15:00',
    text: (
      <>
        <b>Сверил меню с прайсом.</b> Все цены совпадают.
      </>
    ),
    label: 'Открыть меню',
    preset: 'page',
  },
] as const satisfies readonly { time: string; text: ReactNode; label: string; preset: ScenarioId }[]

export function DayNotification() {
  const card = useRef<HTMLElement>(null)
  const [index, setIndex] = useState(0)
  const notice = notices[index]!
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const timer = window.setInterval(() => {
      const node = card.current
      if (!node || reduced.matches || document.hidden) return
      const { top, bottom } = node.getBoundingClientRect()
      if (bottom < 0 || top >= window.innerHeight) return
      // Keep the link in place while a visitor is about to follow it.
      if (node.matches(':hover, :focus-within')) return
      setIndex((previous) => (previous + 1) % notices.length)
    }, 6500)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <figcaption ref={card} className={styles.notice}>
      <div key={notice.time}>
        <div className={styles.sender}>
          <BrandSymbol size={36} />
          <b>Радити</b>
          <time>{notice.time}</time>
        </div>
        <p>{notice.text}</p>
        <a href="#reactor" data-preset={notice.preset}>
          {notice.label} <LandingIcon name="arrow-right" size={17} strokeWidth={1.8} />
        </a>
      </div>
    </figcaption>
  )
}
