// The one story of the landing: the fictional cafe «Крошка» and the everyday tasks its owner gives
// the assistant (owner's request of 15.11.2026: «ИИ-помощник на каждый день», docs/plan/83; the
// design F★ «Тихая мощь», docs/plan/103). No 'use client' here: the server page and the client
// islands read the same words, so a request or a result is written once. Every task is one a chat
// does today: it searches the web and opens sites in its browser, reads the files of the chat,
// writes a text, makes a document and publishes a page by a link. The cafe is fictional: the
// examples say so under their cards. Typed with plain spaces: a component passes them through nbsp().

/** A line of a result: what it is about and its value; the line that answers the request is marked. */
export type ResultRow = { label: string; value: string; marked?: boolean }

/** What a request gives back, as the card of the first screen shows it. */
export type HeroResult = {
  title: string
  /** The address of a published page, over its rows. */
  link?: string
  rows?: readonly ResultRow[]
  /** A ready text: a letter. */
  letter?: string
}

type HeroExample = HeroResult & {
  /** The name of the request on its chip. */
  label: string
  /** What the owner writes. */
  request: string
  /** The three steps of the work, as the chat shows them. */
  steps: readonly [string, string, string]
}

/** The address of the page of the cafe: a page of the service, by its own link. */
export const PAGE_ADDRESS = 'kroshka.pages.raditi.ru'

const examples = {
  compare: {
    label: 'Сравнить цены',
    request: 'Найди трёх поставщиков кофейного зерна и сравни цены за килограмм',
    steps: [
      'Открыл свой браузер на трёх сайтах',
      'Сверил цены и доставку',
      'Собрал таблицу в документ',
    ],
    title: 'Таблица по трём поставщикам',
    rows: [
      { label: 'Обжарня №7 · доставка завтра', value: '1 390 ₽ / кг', marked: true },
      { label: 'Зерно и Ко · от 10 кг', value: '1 540 ₽ / кг' },
      { label: 'Бобовый двор · самовывоз', value: '1 620 ₽ / кг' },
    ],
  },
  page: {
    label: 'Сделать страницу',
    request: 'Сделай страницу с нашим меню и дай ссылку для клиентов',
    steps: [
      'Собрал аккуратную страницу меню',
      'Проверил, что страница открывается по ссылке',
      'Выдал ссылку для клиентов',
    ],
    title: 'Страница готова по ссылке',
    link: PAGE_ADDRESS,
    rows: [
      { label: 'Капучино · 300 мл', value: '240 ₽' },
      { label: 'Лавандовый раф', value: '290 ₽' },
    ],
  },
  contract: {
    label: 'Проверить договор',
    request: 'Прочитай договор аренды и выпиши главные сроки и штрафы',
    steps: ['Прочитал все 14 страниц', 'Выделил сроки и штрафы', 'Сложил короткую выжимку'],
    title: 'Три главных пункта договора',
    rows: [
      { label: 'Пеня за просрочку (п. 4.2)', value: '0,5% в день', marked: true },
      { label: 'Уведомление о выезде', value: 'за 60 дней' },
      { label: 'Индексация ставки', value: 'до 7% в год' },
    ],
  },
  letter: {
    label: 'Написать письмо',
    request: 'Напиши поставщику вежливо: переносим поставку на пятницу',
    steps: [
      'Подобрал вежливый спокойный тон',
      'Подставил детали поставки',
      'Текст готов к отправке',
    ],
    title: 'Готовое письмо — можно отправлять',
    letter:
      '«Иван, добрый день! Удобно ли перенести нашу поставку зерна (12 кг) на пятницу до 11:00? Заранее спасибо!»',
  },
  expenses: {
    label: 'Собрать расходы',
    request: 'Собери из моих 12 счетов простую таблицу расходов за октябрь',
    steps: ['Прочитал 12 счетов из чата', 'Разнёс траты по категориям', 'Посчитал итог в таблице'],
    title: 'Расходы за октябрь',
    rows: [
      { label: 'Зерно и молоко · 6 счетов', value: '94 200 ₽' },
      { label: 'Упаковка и стаканы · 4 счёта', value: '36 250 ₽' },
      { label: 'Итого за октябрь', value: '148 900 ₽', marked: true },
    ],
  },
} as const satisfies Record<string, HeroExample>

export type ExampleId = keyof typeof examples

/** The requests of the first screen, in the order of their chips. */
export const exampleIds = Object.keys(examples) as ExampleId[]

export const heroExamples: Record<ExampleId, HeroExample> = examples

/** The words by which a request of the visitor's own is taken for one of the examples. */
const keywords: readonly [ExampleId, readonly string[]][] = [
  ['letter', ['письм', 'ответ']],
  ['page', ['страниц', 'меню', 'сайт', 'прайс', 'ссылк']],
  ['contract', ['договор', 'штраф', 'файл', 'pdf']],
  ['expenses', ['расход', 'счёт', 'счет', 'таблиц']],
  ['compare', ['цен', 'сравн', 'поставщик', 'зерн']],
]

/**
 * The example a request of the visitor's own is closest to, or null: then the card shows a result
 * in general words. Nothing is sent anywhere: the first screen only shows what the chat would give.
 */
export function exampleFor(request: string): ExampleId | null {
  const lower = request.toLowerCase()
  return keywords.find(([, words]) => words.some((word) => lower.includes(word)))?.[0] ?? null
}

/** The steps and the result of a request that matches no example. */
export const generalExample = {
  steps: ['Понял задачу из обычных слов', 'Проверил нужные данные', 'Собрал аккуратный итог'],
  title: 'Результат по вашей просьбе',
  rows: [
    { label: 'Что получите', value: 'Документ, таблицу или страницу', marked: true },
    { label: 'Если нужно поправить', value: 'Скажите словами' },
    { label: 'Если передумали', value: 'Отмените просьбу' },
  ],
} as const satisfies Omit<HeroExample, 'label' | 'request'>

/** The longest a request of the visitor's own is shown in the card. */
export const REQUEST_SHOWN_CHARS = 140

/** The four examples under «Возможности»: one request, one finished result. */
export const stories = [
  {
    title: 'Сравнить цены',
    request: 'Найди трёх поставщиков зерна и сравни цены за килограмм',
    rows: examples.compare.rows,
  },
  {
    title: 'Написать письмо',
    request: 'Ответь клиенту вежливо: заказ задержится на два дня',
    letter:
      '«Здравствуйте, Анна! Предупреждаем заранее: ваш заказ приедет в четверг вместо вторника. В заказ добавим пачку свежего зерна за наш счёт.»',
  },
  {
    title: 'Сделать страницу с меню',
    request: 'Сделай страницу с нашим меню и дай ссылку для клиентов',
    link: PAGE_ADDRESS,
    rows: [
      { label: 'Капучино · 300 мл', value: '240 ₽' },
      { label: 'Круассан миндальный', value: '210 ₽' },
    ],
  },
  {
    title: 'Разобраться в договоре',
    request: 'Прочитай этот договор аренды и выпиши сроки и штрафы',
    rows: [
      { label: 'Пеня за просрочку (п. 4.2)', value: '0,5% в день', marked: true },
      { label: 'Уведомление о выезде', value: 'за 60 дней' },
      { label: 'Повышение ставки', value: 'не выше 7%' },
    ],
  },
] as const satisfies readonly {
  title: string
  request: string
  link?: string
  rows?: readonly ResultRow[]
  letter?: string
}[]

/** The sites of the browser under «Свой браузер»: the visitor picks one of the three. */
export const browserSites = [
  {
    name: 'Обжарня №7',
    host: 'obzharnya7.example',
    price: '1 390 ₽ / кг',
    note: 'Доставка завтра',
  },
  { name: 'Зерно и Ко', host: 'zernoiko.example', price: '1 540 ₽ / кг', note: 'От 10 кг' },
  { name: 'Бобовый двор', host: 'bobovydvor.example', price: '1 620 ₽ / кг', note: 'Самовывоз' },
] as const
