'use client'

import { AnimatedBrandSymbol } from '@repo/ui/animated-brand-symbol'
import Link from 'next/link'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { nbsp } from '@/lib/nbsp'

import { LandingIcon } from './landing-icons'
import {
  generalScenario,
  monolithScenarios,
  REQUEST_SHOWN_CHARS,
  scenarioFor,
  scenarioIds,
  type ScenarioId,
} from './landing-story'
import { MonolithCanvas } from './monolith-canvas'
import styles from './monolith.module.css'

/** Pause while the first step of the reactor runs; skipped under reduced motion. */
export const HERO_PAUSE_MS = 420

const REQUEST_MAX_CHARS = 200
const FIRST: ScenarioId = 'compare'

const marqueeItems = [
  'ОБЛАЧНЫЙ БРАУЗЕР С ПЕРЕХВАТОМ УПРАВЛЕНИЯ',
  'СТРАНИЦЫ ПО ССЫЛКЕ PAGES.RADITI.RU',
  'АВТОПИЛОТ ПО РАСПИСАНИЮ 24/7',
  'TELEGRAM + ВКОНТАКТЕ + ПОЧТА',
  'НАВЫКИ SKILL.MD И ПРОЕКТЫ С ПАМЯТЬЮ',
  'ДО 20 ЗАПРОСОВ В ДЕНЬ БЕСПЛАТНО БЕЗ VPN',
] as const

const arrow = { size: 20, strokeWidth: 1.8, linecap: 'round', linejoin: 'round' } as const

/**
 * Combined Hero + Kinetic Marquee + Section 01 «Реактор выполнения»
 * (docs/plan/116-landing-monolith.md). The command slot in the hero drives the 3-column execution
 * reactor right below: live steps, cloud browser with human takeover, finished artifact and undo.
 */
export function MonolithStudio({
  action,
  telemetryRight,
  terms,
}: {
  action: { readonly href: string; readonly label: string }
  telemetryRight: string
  terms: string
}) {
  const id = useId()
  const [shown, setShown] = useState<ScenarioId | null>(FIRST)
  const [chosen, setChosen] = useState<ScenarioId | null>(FIRST)
  const [request, setRequest] = useState<string>(monolithScenarios[FIRST].request)
  const [undone, setUndone] = useState(false)
  const [busy, setBusy] = useState(false)
  const [takeover, setTakeover] = useState(false)
  const [pickedSite, setPickedSite] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  const runScenario = (next: ScenarioId | null) => {
    setShown(next)
    setUndone(false)
    setPickedSite(0)
    if (timer.current) clearTimeout(timer.current)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setBusy(false)
      return
    }
    setBusy(true)
    timer.current = setTimeout(() => {
      timer.current = null
      setBusy(false)
    }, HERO_PAUSE_MS)
  }

  const pick = (scenarioId: ScenarioId) => {
    setChosen(scenarioId)
    setRequest(monolithScenarios[scenarioId].request)
    runScenario(scenarioId)
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const text = request.trim()
    if (text === '') return
    const exact = scenarioIds.find((item) => monolithScenarios[item].request === text)
    if (exact) {
      pick(exact)
      return
    }
    setChosen(null)
    runScenario(scenarioFor(text))
  }

  const scenario = shown === null ? generalScenario : monolithScenarios[shown]
  const own = chosen === null ? request.trim().slice(0, REQUEST_SHOWN_CHARS) : null
  const activeSite = scenario.sites[pickedSite] ?? scenario.sites[0]

  return (
    <div className={styles.studioShell}>
      {/* HERO */}
      <section className={styles.hero} aria-labelledby="hero-title">
        <MonolithCanvas />

        <div className={styles.heroInner}>
          <div className={styles.telemetry}>
            <span className={styles.telemetryBadge}>
              <i className={styles.liveDot} aria-hidden="true" />
              {nbsp('ИИ-помощник на каждый день · в РФ без VPN')}
            </span>
            <span className={styles.telemetryRight}>{nbsp(telemetryRight)}</span>
          </div>

          <div className={styles.heroGrid}>
            <div className={styles.heroMain}>
              <h1 id="hero-title" className={styles.heroTitle}>
                <span className={styles.heroLine}>{nbsp('Не чат-бот.')}</span>
                <span className={styles.heroLine}>
                  <span className={styles.heroMarkerWord}>Личная</span> фабрика
                </span>
                <span className={styles.heroLine}>
                  <em className={styles.heroAccentBox}>действий.</em>
                </span>
              </h1>
            </div>

            <div className={styles.heroSide}>
              <p className={styles.heroLead}>
                {nbsp(
                  'Пишете обычными словами — Радити сам открывает свой браузер, сверяет цены, собирает таблицы, публикует страницы по ссылке и присылает готовое в Telegram и на почту.',
                )}
              </p>

              <div className={styles.heroBrandNote}>
                <span className={styles.heroSignSpin} aria-hidden="true">
                  <AnimatedBrandSymbol size={36} />
                </span>
                <span>{nbsp('Каждый шаг на виду. Можно перехватить и отменить.')}</span>
              </div>

              <div className={styles.heroCtaBlock}>
                <Link href={action.href} className={styles.primaryButton}>
                  {action.label} <LandingIcon name="arrow-right" {...arrow} />
                </Link>
                <p className={styles.heroTerms}>{nbsp(terms)}</p>
              </div>
            </div>
          </div>

          {/* Interactive Command Slot */}
          <div className={styles.commandSlot}>
            <form className={styles.commandForm} onSubmit={submit} aria-label="Просьба для примера">
              <div className={styles.commandField}>
                <span className={styles.cmdBadge} aria-hidden="true">
                  CMD
                </span>
                <label htmlFor={`${id}-request`} className={styles.srOnly}>
                  Напишите просьбу
                </label>
                <input
                  id={`${id}-request`}
                  className={styles.commandInput}
                  value={request}
                  onChange={(event) => setRequest(event.target.value)}
                  maxLength={REQUEST_MAX_CHARS}
                  autoComplete="off"
                  enterKeyHint="go"
                  placeholder="Напишите задачу обычными словами — например, «сравни цены»"
                />
              </div>
              <button type="submit" className={styles.commandSubmit}>
                Показать <span aria-hidden="true">→</span>
              </button>
            </form>

            <div className={styles.chips} role="group" aria-label="Примеры просьб">
              <span className={styles.chipsLabel} aria-hidden="true">
                Сценарии:
              </span>
              {scenarioIds.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={styles.chip}
                  aria-pressed={chosen === item}
                  onClick={() => pick(item)}
                >
                  <span className={styles.chipIndex} aria-hidden="true">
                    {monolithScenarios[item].index}
                  </span>
                  {monolithScenarios[item].chipLabel}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Kinetic Amber Marquee */}
        <div className={styles.marquee} aria-hidden="true">
          <div className={styles.marqueeTrack}>
            {[0, 1].map((dup) => (
              <div key={dup} className={styles.marqueeGroup}>
                {marqueeItems.map((item) => (
                  <span key={`${dup}-${item}`} className={styles.marqueeItem}>
                    ★ {item}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION 01: EXECUTION REACTOR */}
      <section id="reactor" className={styles.reactorBand} aria-labelledby="reactor-title">
        <div className={styles.sectionInner}>
          <div className={styles.reactorHead}>
            <div data-reveal>
              <p className={styles.kicker}>
                {nbsp('01 / ДВИГАТЕЛЬ В РАЗРЕЗЕ · ПРИМЕР КОФЕЙНИ «КРОШКА»')}
              </p>
              <h2 id="reactor-title" className={styles.sectionTitle}>
                {nbsp('Видите каждый шаг. Управляете в любой момент.')}
              </h2>
            </div>

            <div className={styles.reactorControls}>
              <button
                type="button"
                className={styles.undoButton}
                onClick={() => setUndone(!undone)}
                disabled={busy}
              >
                <LandingIcon
                  name="undo"
                  size={16}
                  strokeWidth={1.8}
                  linecap="round"
                  linejoin="round"
                />
                {undone ? 'Вернуть результат' : 'Отменить просьбу'}
              </button>
              <span className={styles.samplePill}>Пример</span>
            </div>
          </div>

          <div className={styles.reactorGrid} data-busy={busy ? '' : undefined}>
            {/* Column 1: Steps */}
            <div className={styles.reactorCard}>
              <div>
                <div className={styles.cardTop}>
                  <span className={styles.cardKicker}>ХОД ВЫПОЛНЕНИЯ</span>
                  <span className={styles.statusChip}>
                    {undone ? 'ОТМЕНЕНО' : busy ? 'В РАБОТЕ' : 'ГОТОВО · 3 ШАГА'}
                  </span>
                </div>

                <div className={styles.promptBox}>
                  <span className={styles.promptLabel}>Ваша просьба</span>
                  <p className={styles.promptText}>
                    {nbsp(own ?? (shown === null ? request : monolithScenarios[shown].request))}
                  </p>
                </div>

                <ol className={styles.stepsList} role="list" aria-busy={busy}>
                  {scenario.steps.map((step, index) => {
                    const state = undone ? 'undone' : busy ? (index === 0 ? 'now' : 'wait') : 'done'
                    return (
                      <li key={step} className={styles.stepItem} data-state={state}>
                        <span className={styles.stepBadge} aria-hidden="true">
                          {state === 'done' ? (
                            <LandingIcon
                              name="check"
                              size={14}
                              strokeWidth={2.4}
                              linecap="round"
                              linejoin="round"
                            />
                          ) : state === 'undone' ? (
                            '×'
                          ) : (
                            index + 1
                          )}
                        </span>
                        <span>
                          {nbsp(step)}
                          {state === 'now' && <span className={styles.srOnly}>: в работе</span>}
                        </span>
                      </li>
                    )
                  })}
                </ol>
              </div>

              <div className={styles.cardFoot}>
                <span>
                  {nbsp(
                    undone
                      ? 'Отменено. Всё как было.'
                      : 'Каждый шаг на виду. Просьбу можно отменить.',
                  )}
                </span>
                <span className={styles.creditsTag}>{scenario.creditsHint}</span>
              </div>
            </div>

            {/* Column 2: Cloud Browser with Human Takeover */}
            <div className={styles.reactorCard}>
              <div>
                <div className={styles.cardTop}>
                  <span className={styles.browserHostWrap}>
                    <i
                      className={styles.browserDot}
                      data-takeover={takeover ? '' : undefined}
                      aria-hidden="true"
                    />
                    <span className={styles.browserHost}>{scenario.host}</span>
                  </span>
                  <button
                    type="button"
                    className={styles.takeoverButton}
                    data-on={takeover ? '' : undefined}
                    onClick={() => setTakeover(!takeover)}
                  >
                    {takeover ? 'Вернуть Радити' : 'Взять управление'}
                  </button>
                </div>

                <div className={styles.browserViewport}>
                  <div className={styles.browserMeta}>
                    <span>{takeover ? 'УПРАВЛЯЕТЕ ВЫ' : 'ОБЛАЧНЫЙ БРАУЗЕР · СМОТРИТ РАДИТИ'}</span>
                    <span>1440×900</span>
                  </div>

                  <div className={styles.sitesList} role="group" aria-label="Элементы в браузере">
                    {scenario.sites.map((item, index) => (
                      <button
                        key={item.name}
                        type="button"
                        className={styles.siteRow}
                        aria-pressed={pickedSite === index}
                        onClick={() => setPickedSite(index)}
                      >
                        <span className={styles.siteInfo}>
                          <strong>{nbsp(item.name)}</strong>
                          <span>{nbsp(item.note)}</span>
                        </span>
                        <span className={styles.sitePrice} data-best={item.best ? '' : undefined}>
                          {nbsp(item.price)}
                        </span>
                      </button>
                    ))}
                  </div>

                  {!takeover && (
                    <div
                      className={styles.cursorTag}
                      aria-hidden="true"
                      style={{
                        transform: `translate(${24 + pickedSite * 14}px, ${14 + pickedSite * 58}px)`,
                      }}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" focusable="false">
                        <path d="M4 2l16 10-7 2-3 7z" className={styles.cursorArrow} />
                      </svg>
                      <span>РАДИТИ</span>
                    </div>
                  )}
                </div>
              </div>

              <p className={styles.browserLog} aria-live="polite">
                {nbsp(
                  takeover
                    ? `Вы выбрали ${activeSite.name} (${activeSite.price}) — Радити учтёт это в итоге.`
                    : `Радити сверил ${activeSite.name}: ${activeSite.price}, ${activeSite.note.toLowerCase()}.`,
                )}
              </p>
            </div>

            {/* Column 3: Finished Artifact (High-Contrast Cream Card) */}
            <div className={styles.artifactCard} aria-live="polite">
              <div>
                <div className={styles.artifactTop}>
                  <span className={styles.artifactKicker}>ГОТОВЫЙ РЕЗУЛЬТАТ</span>
                  <span className={styles.artifactBadge}>{scenario.badge}</span>
                </div>

                {undone ? (
                  <div className={styles.artifactUndone}>
                    <h3 className={styles.artifactTitle}>Просьба отменена</h3>
                    <p className={styles.artifactLetter}>
                      {nbsp(
                        'Разговор вернулся к тому, что было до этой просьбы. Ничего не сохранено и не отправлено.',
                      )}
                    </p>
                  </div>
                ) : (
                  <div className={styles.artifactContent}>
                    {scenario.link && (
                      <p className={styles.artifactLink}>
                        <span className={styles.nowrap}>{scenario.link}</span>
                      </p>
                    )}
                    <h3 className={styles.artifactTitle}>{nbsp(scenario.artifactTitle)}</h3>
                    {own && (
                      <p className={styles.ownRequest}>
                        <span className={styles.srOnly}>Ваша просьба: </span>«{own}»
                      </p>
                    )}
                    {scenario.rows && (
                      <ul className={styles.resultRows} role="list">
                        {scenario.rows.map(({ label, value, marked }) => (
                          <li
                            key={label}
                            className={styles.resultRow}
                            data-marked={marked ? '' : undefined}
                          >
                            <span>{nbsp(label)}</span>
                            <strong>{nbsp(value)}</strong>
                          </li>
                        ))}
                      </ul>
                    )}
                    {scenario.letter && (
                      <p className={styles.artifactLetter}>{nbsp(scenario.letter)}</p>
                    )}
                    {scenario.approvalNote && (
                      <p className={styles.approvalPill}>{nbsp(scenario.approvalNote)}</p>
                    )}
                  </div>
                )}
              </div>

              <div className={styles.artifactFoot}>
                <span>Веб-кабинет · Telegram</span>
                <strong>ГОТОВО К РАБОТЕ</strong>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
