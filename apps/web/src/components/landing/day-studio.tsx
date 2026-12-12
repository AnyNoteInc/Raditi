'use client'

import { BrandSymbol } from '@repo/ui/brand-symbol'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { nbsp } from '@/lib/nbsp'

import { LandingIcon } from './landing-icons'
import { presetRun, scenarioFor, scenarioIds, scenarios, type ScenarioRun } from './landing-story'
import styles from './day.module.css'
import shared from './landing.module.css'

const stroke = { strokeWidth: 1.8, linecap: 'round', linejoin: 'round' } as const
const STEP_MS = 380
const initial = presetRun('page')

function SourcePreview({ run }: { run: ScenarioRun }) {
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [takeover, setTakeover] = useState(false)
  const [picked, setPicked] = useState(0)
  const { rows, host, artifactTitle } = run.example
  const selected = rows[picked]!
  const documentMode = run.id === 'contract'

  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <LandingIcon name={documentMode ? 'document' : 'monitor'} size={18} {...stroke} />
        {documentMode ? 'Открыть документ' : 'Открыть браузер'}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={title}
        className={styles.dialog}
        onClose={() => {
          setTakeover(false)
          setPicked(0)
        }}
      >
        <div className={styles.dialogHead}>
          <strong id={title}>{nbsp(host)}</strong>
          <button type="button" aria-label="Закрыть" onClick={() => dialog.current?.close()}>
            <LandingIcon name="close" size={18} {...stroke} />
          </button>
        </div>
        <div className={styles.dialogBody}>
          <div className={styles.flag}>Пример · {takeover ? 'Управляете вы' : 'Радити'}</div>
          <h3>{nbsp(artifactTitle)}</h3>
          <div className={styles.rows}>
            {rows.map(([label, value, note], index) => {
              const content = (
                <>
                  <span>{nbsp(label)}</span>
                  <b>{nbsp(value)}</b>
                  <small>{nbsp(note)}</small>
                </>
              )
              return documentMode ? (
                <div key={label}>{content}</div>
              ) : (
                <button
                  key={label}
                  type="button"
                  aria-pressed={index === picked}
                  onClick={() => setPicked(index)}
                >
                  {content}
                </button>
              )
            })}
          </div>
          {documentMode ? (
            <p>Пример выдержек из вымышленного договора.</p>
          ) : (
            <>
              <p role="status">
                {nbsp(`${takeover ? 'Вы выбрали' : 'Радити сверил'} ${selected.join(' · ')}`)}
              </p>
              <button
                type="button"
                className={styles.takeover}
                onClick={() => setTakeover(!takeover)}
              >
                {takeover ? 'Вернуть Радити' : 'Взять управление'}
              </button>
            </>
          )}
        </div>
      </dialog>
    </>
  )
}

function Paper({ run }: { run: ScenarioRun }) {
  const { example, id, custom, request } = run
  return (
    <>
      <div className={styles.flag}>
        <span>{example.badge}</span>
        {id && (
          <span>
            0{scenarioIds.indexOf(id) + 1} / 0{scenarioIds.length}
          </span>
        )}
      </div>
      <h3>{nbsp(example.artifactTitle)}</h3>
      {custom && <p>«{request}»</p>}
      {id === 'compare' && example.summary && (
        <div className={styles.sum}>{nbsp(example.summary)}</div>
      )}
      {id === 'page' && <p>{example.summary}</p>}
      {id === 'vk' ? (
        <>
          <p className={styles.post}>{nbsp(example.detail)}</p>
          <div className={styles.sum}>{example.summary}</div>
        </>
      ) : (
        <>
          <div className={styles.rows}>
            {example.rows.map(([label, value, note], index) => (
              <div key={label} data-best={id === 'compare' && index === 0}>
                <span>{nbsp(label)}</span>
                <b>{nbsp(value)}</b>
                {id === 'compare' && <small>{nbsp(note)}</small>}
              </div>
            ))}
          </div>
          <p>{nbsp(example.detail)}</p>
        </>
      )}
      {example.meta && (
        <p>
          <b>{nbsp(example.meta)}</b>
        </p>
      )}
    </>
  )
}

export function DayStudio() {
  const errorId = useId()
  const board = useRef<HTMLDivElement>(null)
  const [request, setRequest] = useState(initial.request)
  const [invalid, setInvalid] = useState(false)
  const [run, setRun] = useState(initial)
  const [undone, setUndone] = useState(false)
  const [step, setStep] = useState<number>(initial.example.steps.length)
  const timers = useRef<number[]>([])
  const busy = step < run.example.steps.length

  const start = useCallback((next: ScenarioRun, animate: boolean) => {
    timers.current.forEach((timer) => window.clearTimeout(timer))
    setRun(next)
    setRequest(next.request)
    setInvalid(false)
    setUndone(false)
    const steps = next.example.steps
    if (
      !animate ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      board.current?.closest('[data-paused="true"]')
    ) {
      setStep(steps.length)
      return
    }
    setStep(0)
    timers.current = steps.map((_, index) =>
      window.setTimeout(() => setStep(index + 1), STEP_MS * (index + 1)),
    )
  }, [])

  useEffect(() => {
    // The rotating card in the hero links to an already finished example.
    const onPreset = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return
      const target = event.target.closest<HTMLAnchorElement>('a[href="#reactor"][data-preset]')
      if (!target || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const id = scenarioIds.find((item) => target.dataset.preset === item)
      if (id) start(presetRun(id), false)
    }
    document.addEventListener('click', onPreset)
    return () => {
      document.removeEventListener('click', onPreset)
      timers.current.forEach((timer) => window.clearTimeout(timer))
    }
  }, [start])

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const text = request.trim()
    if (!text) return
    const next = scenarioFor(text)
    if (!next) {
      setInvalid(true)
      return
    }
    start(next, true)
  }

  return (
    <section id="reactor" className={shared.pad} aria-labelledby="reactor-title">
      <div className={shared.wrap}>
        <div className={shared.intro} data-reveal>
          <div className={shared.eyebrow}>Практика</div>
          <h2 id="reactor-title">
            Что можно <em>поручить?</em>
          </h2>
        </div>

        <div className={styles.demo} data-reveal>
          <div className={styles.picker}>
            <p className={styles.overline}>Пример · Кофейня «Крошка»</p>
            <div className={styles.cases} role="group" aria-label="Примеры просьб">
              {scenarioIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={!run.custom && id === run.id}
                  onClick={() => {
                    start(presetRun(id), true)
                    if (window.matchMedia('(max-width: 700px)').matches) {
                      board.current?.scrollIntoView({ block: 'start' })
                    }
                  }}
                >
                  <LandingIcon name={scenarios[id].icon} size={19} {...stroke} />
                  {scenarios[id].chipLabel}
                </button>
              ))}
            </div>
          </div>

          <div ref={board} className={styles.workarea}>
            <div className={styles.request}>
              <div className={styles.who}>
                <BrandSymbol size={32} />
                <strong>Радити</strong>
                <span className={styles.live}>
                  {undone ? 'Отменено' : busy ? 'В работе' : 'Готово'}
                </span>
              </div>
              <form className={styles.command} aria-label="Просьба для примера" onSubmit={submit}>
                <textarea
                  rows={2}
                  maxLength={200}
                  required
                  aria-label="Напишите просьбу"
                  placeholder="Что поручить Радити?"
                  aria-invalid={invalid || undefined}
                  aria-describedby={invalid ? errorId : undefined}
                  value={request}
                  onChange={(event) => {
                    setRequest(event.target.value)
                    setInvalid(false)
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === 'Enter' &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault()
                      event.currentTarget.form?.requestSubmit()
                    }
                  }}
                />
                <button type="submit" aria-label="Показать пример" disabled={!request.trim()}>
                  <LandingIcon name="arrow-up" size={22} {...stroke} />
                </button>
              </form>
              {invalid && (
                <p role="alert" id={errorId}>
                  {nbsp(
                    'Для сравнения укажите целое число от 10 до 999 кг. У одного поставщика минимальная партия 10 кг.',
                  )}
                </p>
              )}
              <ol className={styles.steps} role="list" aria-busy={busy}>
                {run.example.steps.map((label, index) => {
                  const state = undone
                    ? 'undone'
                    : index < step
                      ? 'done'
                      : index === step
                        ? 'now'
                        : 'wait'
                  return (
                    <li key={label} data-state={state}>
                      {nbsp(label)}
                    </li>
                  )
                })}
              </ol>
              <div className={styles.actions}>
                {run.id && !undone && !busy && <SourcePreview run={run} />}
                <button type="button" disabled={busy} onClick={() => setUndone(!undone)}>
                  <LandingIcon name="undo" size={18} {...stroke} />
                  {undone ? 'Вернуть результат' : 'Отменить просьбу'}
                </button>
              </div>
            </div>

            <div className={styles.result} aria-live="polite" aria-busy={busy}>
              <div className={styles.paper} key={busy ? 'busy' : undone ? 'undone' : 'done'}>
                {undone ? (
                  <>
                    <h3>Просьба отменена</h3>
                    <p>
                      {nbsp('Отмена в чате не меняет то, что уже произошло на сторонних сайтах.')}
                    </p>
                  </>
                ) : busy ? (
                  <>
                    <div className={styles.flag}>Ход работы</div>
                    <div className={styles.dots} aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </div>
                    <h3>Готовлю результат</h3>
                  </>
                ) : (
                  <Paper run={run} />
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
