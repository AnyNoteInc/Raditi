'use client'

import { useId, useRef, useState, type KeyboardEvent } from 'react'

import { nbsp } from '@/lib/nbsp'

import { LandingIcon } from './landing-icons'
import { autopilotSlots } from './landing-story'
import styles from './day.module.css'
import shared from './landing.module.css'

const stroke = { strokeWidth: 1.8, linecap: 'round', linejoin: 'round' } as const

export function DayAutopilot() {
  const id = useId()
  const [active, setActive] = useState(0)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const slot = autopilotSlots[active] ?? autopilotSlots[0]
  const panelId = `${id}-panel`
  const tabId = (index: number) => `${id}-slot-${index}`

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = autopilotSlots.length
    const next = new Map([
      ['ArrowRight', (index + 1) % count],
      ['ArrowLeft', (index + count - 1) % count],
      ['Home', 0],
      ['End', count - 1],
    ]).get(event.key)
    if (next === undefined) return
    event.preventDefault()
    setActive(next)
    tabs.current[next]?.focus()
  }

  return (
    <section
      id="autopilot"
      className={`${shared.pad} ${styles.schedule}`}
      aria-labelledby="autopilot-title"
    >
      <div className={shared.wrap}>
        <div className={`${shared.intro} ${styles.heading}`} data-reveal>
          <div className={shared.eyebrow}>Пример · Кофейня «Крошка»</div>
          <h2 id="autopilot-title">
            Один день <em>в кофейне</em>
          </h2>
          <p>
            {nbsp(
              'Задайте расписание один раз. Выберите время и посмотрите, что получит владелица кофейни.',
            )}
          </p>
        </div>

        <div data-reveal>
          <div className={styles.tabs} role="tablist" aria-label="Время запуска">
            {autopilotSlots.map((item, index) => (
              <button
                key={item.time}
                ref={(node) => {
                  tabs.current[index] = node
                }}
                id={tabId(index)}
                type="button"
                role="tab"
                aria-selected={active === index}
                aria-controls={panelId}
                tabIndex={active === index ? 0 : -1}
                onClick={() => setActive(index)}
                onKeyDown={(event) => onKeyDown(event, index)}
              >
                <time>{item.time}</time>
                <LandingIcon name={item.icon} size={20} {...stroke} />
                <span>{item.channel}</span>
              </button>
            ))}
          </div>

          <div
            id={panelId}
            className={styles.panel}
            data-phase={active}
            role="tabpanel"
            aria-labelledby={tabId(active)}
            tabIndex={0}
          >
            <div className={styles.time} aria-hidden="true">
              <span key={slot.time}>{slot.time}</span>
              <small>МСК</small>
            </div>
            <div className={styles.memo} key={slot.channel}>
              <div className={shared.eyebrow}>
                {slot.channel} · {slot.frequency}
              </div>
              <h3>{nbsp(slot.title)}</h3>
              <p>{nbsp(slot.desc)}</p>
              <div className={styles.message}>
                <LandingIcon name="circle-check" size={21} {...stroke} />
                {nbsp(slot.preview)}
              </div>
            </div>
          </div>

          <p className={styles.clarity}>
            <LandingIcon name="info" size={16} {...stroke} />
            {nbsp(
              'По расписанию Радити читает источники и готовит материалы. Вы решаете, что публиковать.',
            )}
          </p>
        </div>
      </div>
    </section>
  )
}
