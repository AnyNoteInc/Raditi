// Single source of truth for the Monolith landing scenarios (docs/plan/116-landing-monolith.md).
// Every scenario uses the fictional cafe «Крошка» and reflects capabilities that exist today:
// cloud browser with takeover, published pages on pages.raditi.ru, document analysis,
// VK community draft with explicit approval, scheduled autopilot, Telegram, mail and SKILL.md.
// Plain spaces only: components pass display copy through nbsp().

export type ResultRow = {
  readonly label: string
  readonly value: string
  readonly marked?: boolean
}

export type BrowserSiteItem = {
  readonly name: string
  readonly price: string
  readonly note: string
  readonly best?: boolean
}

export type MonolithScenario = {
  readonly index: string
  readonly chipLabel: string
  readonly request: string
  readonly steps: readonly [string, string, string]
  readonly badge: string
  readonly host: string
  readonly sites: readonly [BrowserSiteItem, BrowserSiteItem, BrowserSiteItem]
  readonly artifactTitle: string
  readonly link?: string
  readonly rows?: readonly ResultRow[]
  readonly letter?: string
  readonly approvalNote?: string
  readonly creditsHint: string
}

export const PAGE_ADDRESS = 'kroshka.pages.raditi.ru'

const scenarios = {
  compare: {
    index: '01',
    chipLabel: 'Сравнить поставщиков',
    request: 'Найди трёх поставщиков зерна для кофейни «Крошка» и сравни цены за кг',
    steps: [
      'Открыл облачный браузер на трёх сайтах поставщиков',
      'Сверил цену за килограмм, фасовку и срок доставки',
      'Собрал итоговую таблицу и отправил в Telegram',
    ],
    badge: 'ТАБЛИЦА',
    host: 'obzharnya7.example',
    sites: [
      { name: 'Обжарня №7', price: '1 390 ₽ / кг', note: 'Доставка завтра', best: true },
      { name: 'Зерно и Ко', price: '1 540 ₽ / кг', note: 'От 10 кг' },
      { name: 'Бобовый двор', price: '1 620 ₽ / кг', note: 'Самовывоз' },
    ],
    artifactTitle: 'Сравнение поставщиков зерна',
    rows: [
      { label: 'Обжарня №7 · доставка завтра', value: '1 390 ₽ / кг', marked: true },
      { label: 'Зерно и Ко · от 10 кг', value: '1 540 ₽ / кг' },
      { label: 'Бобовый двор · самовывоз', value: '1 620 ₽ / кг' },
    ],
    creditsHint: '~5 кр.',
  },
  page: {
    index: '02',
    chipLabel: 'Сделать страницу меню',
    request: 'Сделай страницу с нашим меню кофейни «Крошка» и дай ссылку клиентам',
    steps: [
      'Собрал аккуратную адаптивную страницу меню',
      'Проверил, как страница открывается на телефоне',
      'Опубликовал по адресу kroshka.pages.raditi.ru',
    ],
    badge: 'СТРАНИЦА',
    host: PAGE_ADDRESS,
    sites: [
      { name: 'Капучино · 300 мл', price: '240 ₽', note: 'В меню', best: true },
      { name: 'Лавандовый раф', price: '290 ₽', note: 'В меню' },
      { name: 'Круассан миндальный', price: '210 ₽', note: 'В меню' },
    ],
    artifactTitle: 'Меню кофейни «Крошка»',
    link: PAGE_ADDRESS,
    rows: [
      { label: 'Капучино · 300 мл', value: '240 ₽' },
      { label: 'Лавандовый раф', value: '290 ₽' },
      { label: 'Круассан миндальный', value: '210 ₽' },
    ],
    creditsHint: '15–25 кр.',
  },
  contract: {
    index: '03',
    chipLabel: 'Проверить договор PDF',
    request: 'Прочитай договор аренды и выпиши главные сроки и штрафы',
    steps: [
      'Прочитал загруженный договор на 14 страниц',
      'Выделил пункты про пеню, индексацию и выезд',
      'Сложил короткую выжимку на один экран',
    ],
    badge: 'ДОКУМЕНТ',
    host: 'dogovor_arendy.pdf',
    sites: [
      { name: 'Пункт 4.2 · Пеня', price: '0,5% в день', note: 'Высокий риск', best: true },
      { name: 'Пункт 7.1 · Выезд', price: 'за 60 дней', note: 'Уведомление' },
      { name: 'Пункт 5.4 · Ставка', price: 'до 7% в год', note: 'Индексация' },
    ],
    artifactTitle: 'Главные пункты договора аренды',
    rows: [
      { label: 'Пеня за просрочку (п. 4.2)', value: '0,5% в день', marked: true },
      { label: 'Уведомление о выезде', value: 'за 60 дней' },
      { label: 'Индексация ставки', value: 'до 7% в год' },
    ],
    creditsHint: '~5 кр.',
  },
  vk: {
    index: '04',
    chipLabel: 'Пост в ВКонтакте',
    request: 'Посмотри статистику группы ВК и подготовь пост про сезонный раф на пятницу',
    steps: [
      'Проверил охваты последних постов сообщества ВКонтакте',
      'Подготовил текст и отложенную дату на пятницу 11:00',
      'Сохранил черновик — публикация только по вашей кнопке',
    ],
    badge: 'ВКОНТАКТЕ',
    host: 'vk.com/kroshka.example',
    sites: [
      { name: 'Охват постов за 14 дней', price: '4 820', note: '+18% к прошлому', best: true },
      { name: 'Лучшее время поста', price: 'Пт · 11:00', note: 'По статистике' },
      { name: 'Статус публикации', price: 'Черновик', note: 'Ждёт подтверждения' },
    ],
    artifactTitle: 'Черновик поста для ВКонтакте',
    letter:
      '«В эту пятницу в „Крошке“ возвращается мандариновый раф на свежем зерне. Первым 15 гостям — тёплый миндальный круассан за наш счёт. Ждём с 8:00!»',
    approvalNote: 'Пт 11:00 · не опубликуется без вашего нажатия',
    creditsHint: '~5 кр.',
  },
} as const satisfies Record<string, MonolithScenario>

export type ScenarioId = keyof typeof scenarios

export const scenarioIds = Object.keys(scenarios) as ScenarioId[]

export const monolithScenarios: Record<ScenarioId, MonolithScenario> = scenarios

const keywords: readonly [ScenarioId, readonly string[]][] = [
  ['vk', ['вк', 'вконтакт', 'пост', 'сообществ', 'групп']],
  ['page', ['страниц', 'меню', 'сайт', 'прайс', 'ссылк']],
  ['contract', ['договор', 'штраф', 'файл', 'pdf', 'аренд']],
  ['compare', ['цен', 'сравн', 'поставщик', 'зерн', 'расход', 'счет', 'счёт', 'таблиц']],
]

export function scenarioFor(request: string): ScenarioId | null {
  const lower = request.toLowerCase()
  return keywords.find(([, words]) => words.some((word) => lower.includes(word)))?.[0] ?? null
}

export const generalScenario: Omit<MonolithScenario, 'index' | 'chipLabel' | 'request'> = {
  steps: [
    'Понял задачу из обычных слов',
    'Проверил нужные данные в своём браузере',
    'Собрал аккуратный готовый итог',
  ],
  badge: 'РЕЗУЛЬТАТ',
  host: 'raditi.ru/preview.example',
  sites: [
    { name: 'Проверка источников', price: 'Готово', note: 'Открытые сайты', best: true },
    { name: 'Оформление итога', price: 'Документ', note: 'Или страница' },
    { name: 'Контроль шага', price: '1 клик', note: 'Можно отменить' },
  ],
  artifactTitle: 'Результат по вашей просьбе',
  rows: [
    { label: 'Что получите', value: 'Документ, таблицу или страницу', marked: true },
    { label: 'Если нужно поправить', value: 'Скажите словами' },
    { label: 'Если передумали', value: 'Отмените просьбу' },
  ],
  creditsHint: '~5 кр.',
}

export const REQUEST_SHOWN_CHARS = 140

export type AutopilotSlot = {
  readonly id: string
  readonly time: string
  readonly shortLabel: string
  readonly angle: number
  readonly channel: string
  readonly title: string
  readonly desc: string
  readonly preview: string
}

export const autopilotSlots: readonly AutopilotSlot[] = [
  {
    id: 'morning-mail',
    time: '08:00',
    shortLabel: 'Утро / Почта',
    angle: 120,
    channel: 'ПОЧТА · КАЖДЫЙ БУДНИЙ ДЕНЬ',
    title: 'Утренняя сводка цен поставщиков',
    desc: 'В 08:00 Радити обходит сайты поставщиков в режиме чтения, фиксирует изменения цен и присылает короткое письмо только на вашу подтверждённую почту.',
    preview: 'Письмо ушло на anna@kroshka.example · Зерно подешевело на 4%',
  },
  {
    id: 'vk-friday',
    time: '11:30',
    shortLabel: 'ВКонтакте',
    angle: 172,
    channel: 'ВКОНТАКТЕ · ПО ПЯТНИЦАМ',
    title: 'Комментарии и черновик поста',
    desc: 'В 11:30 проверяет новые вопросы под постами в сообществе, собирает статистику охватов и готовит черновики ответов — публикация всегда только по вашему клику.',
    preview: '3 ответа и черновик поста ждут вашего подтверждения в чате',
  },
  {
    id: 'page-check',
    time: '15:00',
    shortLabel: 'Мониторинг',
    angle: 225,
    channel: 'СВОЙ БРАУЗЕР · РАЗ В НЕДЕЛЮ',
    title: 'Проверка вашей страницы по ссылке',
    desc: 'В 15:00 открывает kroshka.pages.raditi.ru, сверяет актуальность цен с прайсом в папке проекта и присылает отчёт в кабинет.',
    preview: 'Страница открывается быстро · Все позиции меню актуальны',
  },
  {
    id: 'telegram-evening',
    time: '19:00',
    shortLabel: 'Telegram',
    angle: 285,
    channel: 'TELEGRAM · КАЖДЫЙ ВЕЧЕР',
    title: 'Итоги счетов и расходов за неделю',
    desc: 'В 19:00 сводит счета и файлы, которые вы прислали в Telegram за день, в единую таблицу расходов по категориям и присылает уведомление.',
    preview: 'Сведено 4 счёта · Итого за неделю: 82 650 ₽',
  },
] as const

export const arsenalCards = [
  {
    kicker: '01 · КАНАЛЫ',
    title: 'Веб, Telegram, ВКонтакте и Почта',
    text: 'Надиктуйте просьбу голосом в Telegram по дороге — готовая таблица, письмо на вашу почту и черновик поста в ВКонтакте со статистикой охватов ждут в одном кабинете.',
    tags: ['Telegram-бот', 'ВКонтакте', 'Почта'],
  },
  {
    kicker: '02 · АРТЕФАКТЫ',
    title: 'Не текст — готовый результат по ссылке',
    text: 'Документ, презентация, изображение и живая страница на pages.raditi.ru. Отправляйте прайс, меню или коммерческое предложение клиенту одной чистой ссылкой.',
    tags: ['Документ', 'Презентация', 'Изображение', 'Страница'],
  },
  {
    kicker: '03 · ПАМЯТЬ И НАВЫКИ',
    title: 'Проекты, Git и навыки SKILL.md',
    text: 'Собирайте чаты по одному делу в проекты с инструкциями, файлами, памятью и репозиторием GitHub или GitLab. Подключайте навыки SKILL.md или создавайте свои в диалоге.',
    tags: ['Память проекта', 'SKILL.md', 'GitLab / GitHub'],
  },
] as const
