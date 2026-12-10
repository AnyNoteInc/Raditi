'use client'

import { useId, useRef, useState, type KeyboardEvent } from 'react'

import { nbsp } from '@/lib/nbsp'

import { autopilotSlots } from './landing-story'
import styles from './monolith.module.css'

/**
 * Section 02 «Автопилот по расписанию» (docs/plan/116-landing-monolith.md): full-bleed tangerine
 * band with four interactive schedule slots and a rotating dark-espresso orbital dial.
 */
export function MonolithAutopilot() {
  const id = useId()
  const [active, setActive] = useState(0)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])

  const slot = autopilotSlots[active] ?? autopilotSlots[0]!
  const tabId = (slotId: string) => `${id}-slot-${slotId}`
  const panelId = `${id}-panel`

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = autopilotSlots.length - 1
    const next =
      event.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : event.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null
    if (next === null) return
    event.preventDefault()
    setActive(next)
    tabs.current[next]?.focus()
  }

  return (
    <section id="autopilot" className={styles.autopilotBand} aria-labelledby="autopilot-title">
      <div className={styles.sectionInner}>
        <div className={styles.autopilotGrid}>
          <div className={styles.autopilotCopy} data-reveal>
            <p className={styles.kickerOnAccent}>{nbsp('02 / АВТОПИЛОТ ПО РАСПИСАНИЮ')}</p>
            <h2 id="autopilot-title" className={styles.autopilotTitle}>
              {nbsp('Работает сам, пока вы заняты бизнесом.')}
            </h2>
            <p className={styles.autopilotLead}>
              {nbsp(
                'Настройте расписание словами в чате: каждый день, по будням или раз в неделю. Радити сам соберёт данные, пришлёт сводку на вашу почту или в Telegram и подготовит черновик поста в ВКонтакте — без публикации без вашего клика.',
              )}
            </p>

            <div className={styles.slotGrid} role="tablist" aria-label="Сценарии расписания">
              {autopilotSlots.map((item, index) => (
                <button
                  key={item.id}
                  ref={(node) => {
                    tabs.current[index] = node
                  }}
                  id={tabId(item.id)}
                  type="button"
                  role="tab"
                  className={styles.slotButton}
                  aria-selected={active === index}
                  aria-controls={panelId}
                  tabIndex={active === index ? 0 : -1}
                  onClick={() => setActive(index)}
                  onKeyDown={(event) => onKeyDown(event, index)}
                >
                  <span className={styles.slotTime}>{item.time}</span>
                  <span className={styles.slotLabel}>{nbsp(item.shortLabel)}</span>
                </button>
              ))}
            </div>
          </div>

          <div
            id={panelId}
            className={styles.dialCard}
            role="tabpanel"
            aria-labelledby={tabId(slot.id)}
            tabIndex={0}
          >
            <div className={styles.dialLayout}>
              <div className={styles.dialWrap} aria-hidden="true">
                <svg viewBox="0 0 240 240" className={styles.dialSvg} focusable="false">
                  <circle cx="120" cy="120" r="106" className={styles.dialFace} />
                  <circle cx="120" cy="120" r="82" className={styles.dialRing} />
                  <text x="120" y="34" textAnchor="middle" className={styles.dialMark}>
                    00
                  </text>
                  <text x="208" y="124" textAnchor="middle" className={styles.dialMark}>
                    06
                  </text>
                  <text x="120" y="216" textAnchor="middle" className={styles.dialMark}>
                    12
                  </text>
                  <text x="32" y="124" textAnchor="middle" className={styles.dialMark}>
                    18
                  </text>
                  <g
                    className={styles.dialNeedle}
                    style={{ transform: `rotate(${slot.angle}deg)` }}
                  >
                    <line x1="120" y1="120" x2="120" y2="38" className={styles.dialHand} />
                    <circle cx="120" cy="38" r="7" className={styles.dialTip} />
                  </g>
                  <circle cx="120" cy="120" r="12" className={styles.dialHubOuter} />
                  <circle cx="120" cy="120" r="5" className={styles.dialHubInner} />
                </svg>
              </div>

              <div className={styles.dialDetails}>
                <div className={styles.dialMeta}>
                  <span className={styles.dialChannel}>{nbsp(slot.channel)}</span>
                  <span className={styles.dialMode}>ТОЛЬКО ЧТЕНИЕ</span>
                </div>
                <h3 className={styles.dialTitle}>{nbsp(slot.title)}</h3>
                <p className={styles.dialDesc}>{nbsp(slot.desc)}</p>
                <p className={styles.dialPreview}>
                  <span aria-hidden="true">✓ </span>
                  {nbsp(slot.preview)}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
