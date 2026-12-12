import type { LandingIconName } from './landing-icons'

// All interactions on the landing page use fictional examples. No customer input leaves the page.
type Example = {
  readonly steps: readonly [string, string, string]
  readonly artifactTitle: string
  readonly badge: string
  readonly host: string
  readonly rows: readonly (readonly [string, string, string])[]
  readonly detail: string
  readonly meta?: string
  readonly summary?: string
}

type Preset = Example & {
  readonly chipLabel: string
  readonly icon: LandingIconName
  readonly request: string
}

const money = (value: number) =>
  new Intl.NumberFormat('ru-RU', { useGrouping: 'always' }).format(value) + ' ₽'

function comparison(weight: number): Preset {
  const best = 1390
  const second = 1540
  return {
    chipLabel: 'Сравнить цены',
    icon: 'scale',
    request: `Сравни цены на ${weight} кг зерна у трёх поставщиков`,
    steps: ['Нашёл три прайса', 'Сверил фасовку и условия', `Рассчитал сумму за ${weight} кг`],
    badge: 'Таблица',
    host: 'Прайсы поставщиков',
    rows: [
      ['Обжарня №7', `${money(best)} / кг`, 'Доставка завтра'],
      ['Зерно и Ко', `${money(second)} / кг`, 'От 10 кг'],
      ['Бобовый двор', '1 620 ₽ / кг', 'Самовывоз'],
    ],
    artifactTitle: 'Где заказать зерно',
    summary: money(weight * best),
    detail: `У «Обжарни №7» на ${money(weight * (second - best))} дешевле, чем у «Зерно и Ко». Доставка в расчёт не входит.`,
  }
}

const presets = {
  compare: comparison(10),
  page: {
    chipLabel: 'Собрать меню',
    icon: 'coffee',
    request: 'Собери новое меню кофейни и подготовь страницу для гостей',
    steps: [
      'Прочитал прайс кофейни',
      'Разложил позиции по разделам',
      'Подготовил мобильную страницу',
    ],
    badge: 'Страница',
    host: 'Прайс кофейни',
    rows: [
      ['Капучино', '240 ₽', '300 мл'],
      ['Лавандовый раф', '290 ₽', '300 мл'],
      ['Миндальный круассан', '210 ₽', '1 шт.'],
    ],
    artifactTitle: 'Кофейня «Крошка»',
    summary: 'Меню на сегодня',
    detail: 'Проверьте цены перед публикацией. Позже меню можно обновить по той же ссылке.',
    meta: 'kroshka.pages.raditi.ru',
  },
  contract: {
    chipLabel: 'Проверить PDF',
    icon: 'document',
    request: 'Прочитай договор аренды и выдели сроки и штрафы',
    steps: ['Изучил 14 страниц договора', 'Нашёл условия и сроки', 'Вынес важные пункты в сводку'],
    badge: 'Документ',
    host: 'Аренда.pdf · 14 страниц',
    rows: [
      ['Пеня за просрочку', '0,5% в день', 'Пункт 4.2'],
      ['Уведомление о выезде', 'за 60 дней', 'Пункт 7.1'],
      ['Индексация ставки', 'до 7% в год', 'Пункт 5.4'],
    ],
    artifactTitle: 'Договор аренды',
    detail: 'До подписания проверьте штраф за просрочку, срок уведомления о выезде и индексацию.',
  },
  vk: {
    chipLabel: 'Написать пост',
    icon: 'post',
    request: 'Подготовь пост ВКонтакте про мандариновый раф на пятницу',
    steps: ['Изучил охваты сообщества', 'Выбрал время публикации', 'Подготовил черновик'],
    badge: 'Черновик ВКонтакте',
    host: 'Сообщество кофейни',
    rows: [
      ['Охват постов', '4 820', 'За 14 дней'],
      ['Лучшее время', 'Пт, 11:00', 'По статистике'],
      ['Публикация', 'Черновик', 'Ждёт проверки'],
    ],
    artifactTitle: 'Пятница в «Крошке»',
    detail:
      'В пятницу возвращаем мандариновый раф! Первым 15 гостям подарим миндальный круассан. Мы открываемся в восемь.',
    summary: 'Пт, 11:00',
    meta: 'Публикация только после вашего подтверждения',
  },
} satisfies Record<string, Preset>

export type ScenarioId = keyof typeof presets

export const scenarioIds = Object.keys(presets) as ScenarioId[]
export const scenarios: Record<ScenarioId, Preset> = presets

export const generalScenario: Example = {
  steps: ['Уточняю поручение', 'Подбираю источники', 'Предлагаю формат ответа'],
  badge: 'Пример',
  host: 'Варианты результата',
  artifactTitle: 'Попробуйте один из четырёх примеров',
  rows: [
    ['Сравнение цен', 'Таблица', 'Прайсы поставщиков'],
    ['Меню кофейни', 'Страница', 'Прайс кофейни'],
    ['Условия аренды', 'Сводка', 'Договор в PDF'],
    ['Пост ВКонтакте', 'Черновик', 'Статистика сообщества'],
  ],
  detail:
    'На этой странице можно посмотреть, как Радити решает задачи кофейни. Своё поручение вы сможете отправить в чате после входа.',
}

export type ScenarioRun = {
  id: ScenarioId | null
  example: Example
  request: string
  custom: boolean
}

export function presetRun(id: ScenarioId): ScenarioRun {
  return { id, example: scenarios[id], request: scenarios[id].request, custom: false }
}

const keywords: readonly [ScenarioId, RegExp][] = [
  [
    'vk',
    /(^|\s)пост(а|ы|ов)?(\s|$|[!.,?])|публикац|вконтакт|(^|\s)вк(\s|$)|соцсет|сообществ|групп/i,
  ],
  ['contract', /договор|аренд|штраф|файл|pdf|пдф/i],
  ['page', /меню|страниц|сайт|ссылк/i],
  ['compare', /цен|сравн|зерн|поставщик|закупк|прайс|расход|сч[её]т|таблиц|\d\s*(кг|килограмм)/i],
]

export function scenarioFor(request: string): ScenarioRun | null {
  const exact = scenarioIds.find((id) => scenarios[id].request === request)
  if (exact) return presetRun(exact)

  const id = keywords.find(([, pattern]) => pattern.test(request))?.[0] ?? null
  if (id === 'compare') {
    const amount = request.match(/(-?\d+(?:[.,]\d+)?)\s*(?:кг|килограмм)/i)?.[1]
    const weight = Number(amount ?? 10)
    if (!Number.isInteger(weight) || weight < 10 || weight > 999) return null
    return { id, example: comparison(weight), request, custom: true }
  }
  return { id, example: id ? scenarios[id] : generalScenario, request, custom: true }
}

export const autopilotSlots = [
  {
    time: '08:00',
    icon: 'mail',
    channel: 'Почта',
    frequency: 'По будням',
    title: 'Цены у поставщиков',
    desc: 'К открытию кофейни Радити проверит прайсы и пришлёт сводку на вашу подтверждённую почту.',
    preview: 'Зерно подешевело на 4%',
  },
  {
    time: '11:30',
    icon: 'messages',
    channel: 'ВКонтакте',
    frequency: 'По пятницам',
    title: 'Ответы на комментарии',
    desc: 'Радити соберёт вопросы под постами и предложит ответы. Вы решите, какие из них опубликовать.',
    preview: 'Три ответа и пост ждут проверки',
  },
  {
    time: '15:00',
    icon: 'globe',
    channel: 'Браузер',
    frequency: 'Раз в неделю',
    title: 'Сверка меню с прайсом',
    desc: 'Радити откроет страницу кофейни, сравнит цены с файлом проекта и сообщит о расхождениях.',
    preview: 'Цены в меню совпадают с прайсом',
  },
  {
    time: '19:00',
    icon: 'send',
    channel: 'Telegram',
    frequency: 'Ежедневно',
    title: 'Расходы за день',
    desc: 'Радити соберёт присланные за день счета в одну таблицу и покажет, сколько вы потратили за неделю.',
    preview: 'Учтено 4 счёта. За неделю — 82 650 ₽',
  },
] as const
