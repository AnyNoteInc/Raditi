'use client'

import { BrandSymbol } from '@repo/ui/brand-symbol'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { nbsp } from '@/lib/nbsp'

import { LandingIcon } from './landing-icons'
import { ResultBody } from './landing-result'
import {
  exampleFor,
  exampleIds,
  generalExample,
  heroExamples,
  REQUEST_SHOWN_CHARS,
  type ExampleId,
} from './landing-story'
import styles from './studio.module.css'

/**
 * How long the card shows the first step at work after a request: a pause to see that the work
 * has steps, not an animation. Under reduced motion there is no pause, the result is there at once.
 */
export const HERO_PAUSE_MS = 420

/** The longest request the line takes. */
const REQUEST_MAX_CHARS = 200

const FIRST: ExampleId = 'compare'

/**
 * The studio of the first screen (F★ «Тихая мощь», docs/plan/103): a line of a request with five
 * examples, and a card of the work under it — the steps on the left, the finished result on the
 * right, the undo of the request at the foot of the steps. A request of the visitor's own is taken
 * for the example its words are closest to. Nothing leaves the page: the card shows what the chat
 * would give; the way into the chat is the main action under the card.
 */
export function HeroStudio() {
  const id = useId()
  // The example on show; null while a request of the visitor's own matches none.
  const [shown, setShown] = useState<ExampleId | null>(FIRST)
  // The chip that is pressed: none once the visitor shows a request of their own.
  const [chosen, setChosen] = useState<ExampleId | null>(FIRST)
  const [request, setRequest] = useState<string>(heroExamples[FIRST].request)
  const [undone, setUndone] = useState(false)
  const [busy, setBusy] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  /** Shows a result: after the pause of the first step, or at once under reduced motion. */
  const show = (next: ExampleId | null) => {
    setShown(next)
    setUndone(false)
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

  const pick = (example: ExampleId) => {
    setChosen(example)
    setRequest(heroExamples[example].request)
    show(example)
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const text = request.trim()
    if (text === '') return
    const match = exampleIds.find((example) => heroExamples[example].request === text)
    if (match) {
      pick(match)
      return
    }
    setChosen(null)
    show(exampleFor(text))
  }

  const example = shown === null ? generalExample : heroExamples[shown]
  const own = chosen === null ? request.trim().slice(0, REQUEST_SHOWN_CHARS) : null

  return (
    <div className={styles.studio}>
      <form className={styles.composer} onSubmit={submit} aria-label="Просьба для примера">
        <span className={styles.composerSign} data-busy={busy ? '' : undefined}>
          <BrandSymbol size={26} />
        </span>
        <label htmlFor={`${id}-request`} data-sr-only="">
          Напишите просьбу
        </label>
        <input
          id={`${id}-request`}
          className={styles.input}
          value={request}
          onChange={(event) => setRequest(event.target.value)}
          maxLength={REQUEST_MAX_CHARS}
          autoComplete="off"
          enterKeyHint="go"
          placeholder="Напишите свою просьбу — например, «сравни цены»"
        />
        <button type="submit" className={styles.run}>
          Показать <span aria-hidden="true">→</span>
        </button>
      </form>

      <div className={styles.chips} role="group" aria-label="Примеры просьб">
        {exampleIds.map((example) => (
          <button
            key={example}
            type="button"
            className={styles.chip}
            aria-pressed={chosen === example}
            onClick={() => pick(example)}
          >
            {heroExamples[example].label}
          </button>
        ))}
      </div>

      <div className={styles.panes} data-busy={busy ? '' : undefined}>
        <div className={styles.paneSteps}>
          <div className={styles.kickerRow}>
            <p className={styles.kicker}>{nbsp('Ход работы — всё на виду')}</p>
            {/* The suppliers, the cafe and the figures are made up: the card says so. */}
            <span className={styles.sample}>Пример</span>
          </div>
          <ol className={styles.steps} role="list" aria-busy={busy}>
            {example.steps.map((step, index) => {
              const state = busy ? (index === 0 ? 'now' : 'wait') : 'done'
              return (
                <li key={step} className={styles.step} data-state={state}>
                  <span className={styles.stepSign} aria-hidden="true">
                    {state === 'done' ? (
                      <LandingIcon
                        name="check"
                        size={16}
                        strokeWidth={2.2}
                        linecap="round"
                        linejoin="round"
                      />
                    ) : (
                      <i />
                    )}
                  </span>
                  {nbsp(step)}
                  {state === 'now' && <span data-sr-only="">: в работе</span>}
                </li>
              )
            })}
          </ol>
          <div className={styles.controls}>
            <span className={styles.safeNote}>
              {nbsp(
                undone ? 'Отменено. Всё как было.' : 'Каждый шаг на виду. Просьбу можно отменить.',
              )}
            </span>
            <button
              type="button"
              className={styles.undo}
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
          </div>
        </div>

        <div className={styles.paneResult} aria-live="polite">
          {undone ? (
            <>
              <p className={styles.resultTitle}>Просьба отменена</p>
              <p className={styles.letter}>
                {nbsp(
                  'Разговор вернулся к тому, что было до этой просьбы. Ничего не сохранено и не отправлено.',
                )}
              </p>
            </>
          ) : (
            <>
              <p className={styles.resultTitle}>{nbsp(example.title)}</p>
              {own && (
                <p className={styles.ownRequest}>
                  <span data-sr-only="">Ваша просьба: </span>«{own}»
                </p>
              )}
              <ResultBody {...example} />
            </>
          )}
        </div>
      </div>
    </div>
  )
}
