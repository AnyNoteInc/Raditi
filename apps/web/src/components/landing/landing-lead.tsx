'use client'

import { signupGiftCredits } from '@repo/domain/billing/credit-numbers'
import { leadFieldIssues, leadInputSchema, type LeadField } from '@repo/domain/leads/lead-input'
import { captchaErrorMessage, useSmartCaptcha } from '@repo/ui/captcha'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { SITE_PHONE } from '@/lib/contacts'
import { legalDocumentHref } from '@/lib/legal'
import { nbsp } from '@/lib/nbsp'

import { LandingIcon } from './landing-icons'
import shared from './landing.module.css'
import styles from './lead.module.css'

/** The header the server reads the SmartCaptcha token from (CAPTCHA_HEADER of @repo/auth). */
const CAPTCHA_HEADER = 'x-captcha-response'

type Values = Record<Exclude<LeadField, 'consent'>, string> & { consent: boolean; check: string }

const empty: Values = { name: '', phone: '', consent: false, check: '' }

// Two fields (the owner, 13.11.2026): the fewer a form asks, the more people finish it. Since
// 29.11.2026 the first is the name instead of the site of the business (docs/plan/103): it tells us
// how to greet the visitor; the task is asked when we get in touch.
const fields = [
  {
    key: 'name',
    label: 'Имя',
    type: 'text',
    autoComplete: 'name',
    placeholder: 'Анна',
  },
  {
    key: 'phone',
    label: 'Телефон или Telegram',
    type: 'text',
    autoComplete: 'tel',
    inputMode: 'text',
    placeholder: '+7 или @username',
  },
] as const

/** What the server said, read without trusting its shape. */
function serverAnswer(body: unknown): {
  message?: string
  fields?: Partial<Record<LeadField, string>>
} {
  if (typeof body !== 'object' || body === null) return {}
  const { message, fields: issues } = body as { message?: unknown; fields?: unknown }
  return {
    message: typeof message === 'string' ? message : undefined,
    fields:
      typeof issues === 'object' && issues !== null
        ? (issues as Partial<Record<LeadField, string>>)
        : undefined,
  }
}

/**
 * «Поможем начать»: a lead for help with the first tasks, free of charge (docs/plan/65-landing-platforms-leads.md,
 * Л3; since docs/plan/83 no site is connected). The fields are checked here with the schema the server uses; the lead goes to
 * POST /api/leads with the SmartCaptcha token, and the server writes it before anything leaves for
 * Telegram. The gift is the one of the sign-up (Л4): the lead credits nothing by itself.
 */
export function LandingLead({
  captchaSiteKey,
  isGuest,
}: {
  captchaSiteKey?: string
  isGuest: boolean
}) {
  const id = useId()
  const captcha = useSmartCaptcha(captchaSiteKey, { theme: 'light' })
  const [values, setValues] = useState<Values>(empty)
  const [errors, setErrors] = useState<Partial<Record<LeadField, string>>>({})
  const [tried, setTried] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const doneRef = useRef<HTMLHeadingElement>(null)
  const formRef = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (sent) doneRef.current?.focus()
  }, [sent])

  const check = (next: Values) => {
    const parsed = leadInputSchema.safeParse(next)
    return parsed.success ? {} : leadFieldIssues(parsed.error)
  }

  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    const next = { ...values, [key]: value }
    setValues(next)
    // After the first try a field says at once when it is right again.
    if (tried) setErrors(check(next))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setTried(true)
    setFailure(null)
    const issues = check(values)
    setErrors(issues)
    const first = Object.keys(issues)[0]
    if (first) {
      formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus()
      return
    }
    setBusy(true)
    try {
      let token: string | null
      try {
        token = await captcha.execute()
      } catch (error) {
        const message = captchaErrorMessage(error)
        if (message) setFailure(message)
        return
      }
      const response = await fetch('/api/leads', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { [CAPTCHA_HEADER]: token } : {}),
        },
        body: JSON.stringify(values),
      })
      const answer = serverAnswer(await response.json().catch(() => null))
      if (!response.ok) {
        if (answer.fields) setErrors(answer.fields)
        setFailure(answer.message ?? 'Не удалось отправить заявку. Попробуйте ещё раз.')
        return
      }
      setSent(true)
      setValues(empty)
      setTried(false)
      setErrors({})
    } catch {
      setFailure('Не удалось отправить заявку: нет связи. Проверьте интернет и попробуйте ещё раз.')
    } finally {
      setBusy(false)
    }
  }

  const fieldId = (key: string) => `${id}-${key}`
  const errorId = (key: string) => `${id}-${key}-error`
  const described = (key: LeadField) => (errors[key] ? errorId(key) : undefined)

  return (
    <section id="lead" className={`${shared.pad} ${styles.lead}`} aria-labelledby="lead-title">
      <div className={`${shared.wrap} ${styles.inner}`}>
        <div className={styles.offer} data-reveal>
          <div className={`${shared.intro} ${styles.heading}`}>
            <div className={shared.eyebrow} id={`${id}-title`}>
              Заявка
            </div>
            <h2 id="lead-title">
              С&nbsp;чего <em>начнём?</em>
            </h2>
            <p>
              {nbsp(
                'Оставьте ваш контакт. Мы свяжемся с вами, обсудим задачу и бесплатно поможем начать.',
              )}
            </p>
          </div>
          <a className={styles.direct} href={`tel:${SITE_PHONE.tel}`}>
            <LandingIcon
              name="phone"
              size={18}
              strokeWidth={1.8}
              linecap="round"
              linejoin="round"
            />
            {SITE_PHONE.text}
          </a>
        </div>

        <div className={styles.card} data-reveal>
          {sent ? (
            <div className={styles.done} role="status">
              <svg
                className={styles.doneSign}
                viewBox="0 0 60 60"
                aria-hidden="true"
                focusable="false"
              >
                <circle cx="30" cy="30" r="30" />
                <path d="M30 17.5v25M19.175 23.75l21.65 12.5M19.175 36.25l21.65-12.5" />
              </svg>
              <h3 ref={doneRef} tabIndex={-1}>
                Заявка у&nbsp;нас.
              </h3>
              <p>
                {nbsp(
                  isGuest
                    ? `Свяжемся с вами и поможем начать. Это бесплатно, а ${signupGiftCredits} кредитов придут, как только вы зарегистрируетесь.`
                    : 'Свяжемся с вами и поможем начать. Это бесплатно.',
                )}
              </p>
              <button
                type="button"
                className={`${shared.action} ${styles.again}`}
                onClick={() => setSent(false)}
              >
                Отправить ещё одну
              </button>
            </div>
          ) : (
            <form
              ref={formRef}
              className={styles.form}
              onSubmit={submit}
              noValidate
              aria-labelledby={`${id}-title`}
            >
              {fields.map((field) => (
                <div key={field.key} className={styles.field}>
                  <label htmlFor={fieldId(field.key)}>{field.label}</label>
                  <input
                    id={fieldId(field.key)}
                    name={field.key}
                    type={field.type}
                    autoComplete={field.autoComplete}
                    inputMode={'inputMode' in field ? field.inputMode : undefined}
                    placeholder={field.placeholder}
                    value={values[field.key]}
                    onChange={(event) => set(field.key, event.target.value)}
                    aria-invalid={errors[field.key] ? true : undefined}
                    aria-describedby={described(field.key)}
                    required
                  />
                  {errors[field.key] && (
                    <span id={errorId(field.key)} className={styles.error}>
                      {errors[field.key]}
                    </span>
                  )}
                </div>
              ))}
              {/* The trap: hidden from people and from the keyboard, filled only by robots. Its name
                  and label are like no field a browser fills in by itself. */}
              <div className={styles.trap} aria-hidden="true">
                <label htmlFor={fieldId('check')}>Оставьте это поле пустым</label>
                <input
                  id={fieldId('check')}
                  name="raditi_check"
                  tabIndex={-1}
                  autoComplete="off"
                  data-1p-ignore=""
                  data-lpignore="true"
                  value={values.check}
                  onChange={(event) => set('check', event.target.value)}
                />
              </div>
              <div className={styles.consent}>
                <input
                  id={fieldId('consent')}
                  name="consent"
                  type="checkbox"
                  checked={values.consent}
                  onChange={(event) => set('consent', event.target.checked)}
                  aria-invalid={errors.consent ? true : undefined}
                  aria-describedby={described('consent')}
                  required
                />
                <label htmlFor={fieldId('consent')}>
                  Даю согласие на{' '}
                  <a href={legalDocumentHref('consent')} target="_blank" rel="noreferrer">
                    обработку персональных данных
                  </a>
                </label>
                {errors.consent && (
                  <span id={errorId('consent')} className={styles.error}>
                    {errors.consent}
                  </span>
                )}
              </div>
              {failure && (
                <p className={styles.failure} role="alert">
                  {failure}
                </p>
              )}
              <button
                type="submit"
                className={`${shared.action} ${styles.send}`}
                disabled={busy}
                aria-busy={busy}
              >
                {busy ? 'Отправляем…' : 'Отправить заявку'}
                <LandingIcon
                  name="arrow-right"
                  size={22}
                  strokeWidth={1.8}
                  linecap="round"
                  linejoin="round"
                />
              </button>
              {captcha.widget}
            </form>
          )}
        </div>
      </div>
    </section>
  )
}
