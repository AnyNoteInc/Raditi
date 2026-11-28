'use client'

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

import { nbsp } from '@/lib/nbsp'

import { readable, ResultRows } from './landing-result'
import { browserSites, PAGE_ADDRESS, type ResultRow } from './landing-story'
import styles from './studio.module.css'

/** The four possibilities, one on the screen at a time. */
const tabs = [
  { key: 'browser', label: 'Свой браузер' },
  { key: 'documents', label: 'Документы и страницы' },
  { key: 'telegram', label: 'Telegram и браузер' },
  { key: 'projects', label: 'Проекты и память' },
] as const

type TabKey = (typeof tabs)[number]['key']

/** What a tab tells, besides the browser, which has controls of its own. */
const told: Record<
  Exclude<TabKey, 'browser'>,
  { title: string; text: string; link?: string; rows: ResultRow[] }
> = {
  // Only the kinds of the artifacts there are (docs/plan/93) and a page by a link.
  documents: {
    title: 'Готовые документы и страницы по ссылке',
    text: 'Вместо длинного текста Радити отдаёт рабочий результат: документ, презентацию, изображение или страницу на pages.raditi.ru, которую можно отправить клиенту.',
    link: `${PAGE_ADDRESS} · открыта для клиентов`,
    rows: [
      { label: 'Документ · Коммерческое предложение', value: 'Готово', marked: true },
      { label: 'Презентация · Итоги квартала', value: '6 слайдов' },
      { label: 'Изображение · Афиша дегустации', value: 'Для соцсетей' },
    ],
  },
  telegram: {
    title: 'Один помощник в браузере и в Telegram',
    text: 'Ничего не нужно устанавливать. Напишите или скажите просьбу в Telegram по дороге на работу — готовая таблица, письмо или документ будут ждать вас и в чате, и в кабинете на ноутбуке.',
    rows: [
      { label: '09:14 · Вы в Telegram', value: '«Разбери эти 4 счёта»' },
      {
        label: '09:15 · Радити в Telegram и в кабинете',
        value: 'Таблица готова: 82 650 ₽',
        marked: true,
      },
    ],
  },
  projects: {
    title: 'Проекты с инструкциями и памятью',
    text: 'Соберите чаты по одному делу в проект: задайте правила общения, прикрепите прайс или реквизиты — и Радити будет помнить особенности вашего дела в каждом новом чате.',
    rows: [
      { label: 'Правило проекта «Кофейня Крошка»', value: 'Коротко, тепло, на «вы»', marked: true },
      { label: 'Файлы проекта', value: 'прайс_2026.xlsx · договор.pdf' },
      { label: 'Память проекта', value: 'Поставщик Иван, доставка вт и пт' },
    ],
  },
}

/**
 * «Просто снаружи. Мощно внутри.»: the possibilities of Радити one at a time, behind four tabs
 * (docs/plan/103). The browser can be tried: the visitor picks a site and takes the control over,
 * as in the browser panel of the chat. The heading of the section comes from the page.
 */
export function PowerShowcase({ heading }: { heading: ReactNode }) {
  const id = useId()
  const [current, setCurrent] = useState<TabKey>('browser')
  const [control, setControl] = useState(false)
  const [picked, setPicked] = useState(0)
  const buttons = useRef<(HTMLButtonElement | null)[]>([])

  const tabId = (key: TabKey) => `${id}-tab-${key}`
  const panelId = `${id}-panel`

  // The arrows go round the tabs, Home and End go to the ends: the pattern of a tab list.
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1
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
    setCurrent(tabs[next]!.key)
    buttons.current[next]?.focus()
  }

  const site = browserSites[picked]!

  return (
    <>
      <div className={styles.powerHead}>
        {heading}
        <div className={styles.tabs} role="tablist" aria-label="Возможности Радити">
          {tabs.map((tab, index) => (
            <button
              key={tab.key}
              ref={(node) => {
                buttons.current[index] = node
              }}
              id={tabId(tab.key)}
              type="button"
              role="tab"
              className={styles.tab}
              aria-selected={current === tab.key}
              aria-controls={panelId}
              tabIndex={current === tab.key ? 0 : -1}
              onClick={() => setCurrent(tab.key)}
              onKeyDown={(event) => onKeyDown(event, index)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div
        key={current}
        id={panelId}
        className={styles.stage}
        role="tabpanel"
        aria-labelledby={tabId(current)}
        tabIndex={0}
      >
        {current === 'browser' ? (
          <>
            <div className={styles.copy}>
              <h3>{nbsp('Свой браузер, в который можно зайти')}</h3>
              <p>
                {nbsp(
                  'Радити не гадает по старым данным — он сам открывает нужные сайты в своём браузере и сверяет цены. В любой момент нажмите «Взять управление», поправьте что-то своими руками и верните работу Радити.',
                )}
              </p>
            </div>
            <div className={styles.visual}>
              <span className={styles.sample}>Пример</span>
              <div className={styles.bar}>
                <span className={styles.barStatus}>
                  {site.host} · {control ? 'управляете вы' : 'смотрит Радити'}
                </span>
                <button
                  type="button"
                  className={styles.takeover}
                  data-on={control ? '' : undefined}
                  onClick={() => setControl(!control)}
                >
                  {control ? 'Вернуть Радити' : 'Взять управление'}
                </button>
              </div>
              <div className={styles.sites} role="group" aria-label="Сайты поставщиков">
                {browserSites.map((item, index) => (
                  <button
                    key={item.host}
                    type="button"
                    className={styles.site}
                    aria-pressed={picked === index}
                    onClick={() => setPicked(index)}
                  >
                    <span className={styles.siteName}>{nbsp(item.name)}</span>
                    <strong className={styles.sitePrice}>{nbsp(item.price)}</strong>
                    <span className={styles.siteNote}>{item.note}</span>
                  </button>
                ))}
              </div>
              <p className={styles.log} aria-live="polite">
                {nbsp(
                  control
                    ? `Вы выбрали ${site.name}, ${site.price} — Радити учтёт это в таблице.`
                    : `Радити сверил ${site.name}: ${site.price}, ${site.note.toLowerCase()}.`,
                )}
              </p>
            </div>
          </>
        ) : (
          <>
            <div className={styles.copy}>
              <h3>{nbsp(told[current].title)}</h3>
              <p>{readable(told[current].text)}</p>
            </div>
            <div className={styles.visual}>
              <span className={styles.sample}>Пример</span>
              {told[current].link && <p className={styles.link}>{readable(told[current].link)}</p>}
              <ResultRows rows={told[current].rows} />
            </div>
          </>
        )}
      </div>
    </>
  )
}
