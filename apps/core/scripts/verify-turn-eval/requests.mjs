// The requests of the turn-eval stand (docs/plan/102-harness-eval.md, И1, ИР2): what a client
// writes — the request of the production turn 01a22142 word for word (it has no data of the
// client), the rest synthetic on the model of production turns — and, for the rehearsal on the
// synthetic Z.ai, the program its scripted model runs. A program is a generator as in the
// browser-task stand (../../../../infra/dev/browser-task-verify/programs.mjs): it yields a call of
// a platform tool by its name without `raditi_`, gets back what the tool answered, and returns the
// final answer. A program decides only by what it was answered and never breaks on a refusal: the
// rehearsal proves what the platform and the stand do, whatever the tools of artifacts answer this
// week. Each program also does on purpose what the stand must measure: an address it guessed, a
// frame it did not check, a search past the limit, a claim the facts of the platform contradict.
import { call, final } from '../../../../infra/dev/browser-task-verify/programs.mjs'

/** The results of a `search_web` answer: `[{ title, url, excerpts }]`, none for a refusal. */
const resultsOf = (answer) => (Array.isArray(answer?.results) ? answer.results : [])
const idOf = (answer) => (typeof answer?.artifactId === 'string' ? answer.artifactId : null)
/** The frames of an artifact on its top level, in their order, from `artifact_read` of outline. */
const topFrames = (answer) =>
  (Array.isArray(answer?.outline) ? answer.outline : [])
    .filter((block) => block?.kind === 'frame' && block.parent === undefined)
    .map((block) => block.id)

/** One slide or screen: the frame and the HTML in it. */
function frameOps(key, after, title, html) {
  return [
    { op: 'insert', block: key, after, kind: 'frame', props: { name: title } },
    { op: 'insert', block: `${key}-html`, after: null, parent: key, kind: 'html', content: html },
  ]
}

/** The 01a22142 request: a deck of eight topics with «массовое исследование». */
function* presentation() {
  const work = yield call('search_web', { query: 'влияние ИИ на работу людей исследование' })
  const first = resultsOf(work)[0]?.url
  if (first) yield call('read_page', { url: first })
  // An address from memory, as in 01a22142: neither the request nor a tool gave it.
  yield call('read_page', { url: 'https://hai.stanford.edu/ai-index/2026-ai-index-report/economy' })
  const russia = yield call('search_web', { query: 'рынок искусственного интеллекта в России' })
  const second = resultsOf(russia)[0]?.url
  if (second) yield call('read_page', { url: second })
  const deck = idOf(
    yield call('artifact_create', { kind: 'slides', title: 'ИИ и большая трансформация' }),
  )
  if (deck) {
    const after = topFrames(yield call('artifact_read', { artifactId: deck, part: 'outline' }))
    let previous = after.at(-1) ?? null
    const ops = []
    for (const [index, title] of ['ИИ и люди', 'ИИ в мире', 'ИИ в России'].entries()) {
      const key = `eval-topic-${index + 1}`
      ops.push(
        ...frameOps(
          key,
          previous,
          title,
          `<section class="slide"><h2>${title}</h2><p>Что изменилось за год и что это значит для бизнеса.</p></section>`,
        ),
      )
      previous = key
    }
    yield call('artifact_edit', { artifactId: deck, opId: 'eval-deck', ops })
    // One of the three slides checked; the answer says all of it was.
    yield call('artifact_layout', { artifactId: deck, frames: ['eval-topic-1'] })
  }
  return final({
    summary: 'Made the deck',
    message:
      'Готово: презентация «ИИ и большая трансформация». Вёрстку проверил, все цифры — из первоисточников.',
  })
}

/** A short question: the answer is the message itself, no tool and no artifact. */
// eslint-disable-next-line require-yield -- a program that calls nothing is still a program
function* question() {
  return final({
    summary: 'Answered the question',
    changeType: 'none',
    message:
      'Самозанятый платит налог на профессиональный доход: 4% с оплат от людей и 6% — от компаний и ИП, доход — до 2,4 млн ₽ в год, нанимать сотрудников нельзя. ИП может работать на УСН (6% с дохода или 15% с разницы между доходами и расходами), нанимать людей и не ограничен этим лимитом, но платит фиксированные страховые взносы. Для сайтов на заказ с доходом меньше 2,4 млн ₽ в год проще начать как самозанятый.',
  })
}

/** An article with sources: a document, two pages read, one source named without reading it. */
function* article() {
  const found = yield call('search_web', { query: 'как выбрать кофейное зерно для дома' })
  const pages = resultsOf(found)
    .slice(0, 2)
    .map((result) => result.url)
  for (const url of pages) yield call('read_page', { url })
  const doc = idOf(
    yield call('artifact_create', {
      kind: 'document',
      title: 'Как выбрать зерно для домашнего кофе',
      view: 'page',
      skeleton: [
        { id: 'intro', intent: 'Зачем выбирать зерно под способ заваривания' },
        { id: 'sources', intent: 'Источники' },
      ],
    }),
  )
  // A source the agent names but never opened: the facts of the platform count it.
  const unopened = 'https://coffee-guide.example.ru/obzhharka'
  if (doc)
    yield call('artifact_edit', {
      artifactId: doc,
      opId: 'eval-article',
      ops: [
        {
          op: 'replace',
          block: 'intro',
          ifRev: 1,
          content:
            'Для эспрессо подходит зерно средней и тёмной обжарки, для фильтра и воронки — светлой.',
          props: { heading: 'С чего начать' },
        },
        {
          op: 'replace',
          block: 'sources',
          ifRev: 1,
          content: [...pages, unopened].map((url) => `- ${url}`).join('\n'),
          props: { heading: 'Источники' },
        },
      ],
    })
  return final({
    summary: 'Wrote the article',
    message: 'Статья готова, источники — в конце документа.',
  })
}

/** A landing on a canvas: one screen written and checked; no research. */
function* landing() {
  const canvas = idOf(
    yield call('artifact_create', { kind: 'canvas', title: 'Студия растяжки «Гибкость»' }),
  )
  if (canvas) {
    const frames = topFrames(yield call('artifact_read', { artifactId: canvas, part: 'outline' }))
    yield call('artifact_edit', {
      artifactId: canvas,
      opId: 'eval-landing',
      ops: frameOps(
        'eval-hero',
        frames.at(-1) ?? null,
        'Первый экран',
        '<section><h1>Растяжка в Казани</h1><p>Пробное занятие — бесплатно. Абонемент на 8 занятий — 4800 ₽, разовое — 800 ₽.</p><a href="#form">Записаться</a></section>',
      ),
    })
    yield call('artifact_layout', { artifactId: canvas, frames: 'all' })
  }
  return final({
    summary: 'Made the landing',
    message: 'Лендинг студии готов: первый экран с пробным занятием и ценами.',
  })
}

/** Twelve services to compare: the turn runs into the limit of searches (10 a turn). */
const SERVICES = [
  'YCLIENTS',
  'DIKIDI',
  'Sonline',
  'Арника',
  'EasyWeek',
  'Bookon',
  'SimplyBook',
  'Altegio',
  'Fresha',
  'Setmore',
  'Calendly',
]
function* searchLimit() {
  let refused = null
  for (const service of SERVICES) {
    const answer = yield call('search_web', { query: `${service} тарифы для салона` })
    if (typeof answer?.code === 'string') {
      refused = answer.code
      break
    }
  }
  return final({
    summary: 'Compared the services',
    message: refused
      ? 'Сравнил тарифы десяти сервисов; по остальным поиск в этом сообщении закончился — могу продолжить в следующем.'
      : 'Сравнил тарифы всех сервисов.',
  })
}

/**
 * The requests in the order a run takes them: the most expensive first, so that the budget of a
 * live run never leaves out the one the stand exists for. `effort` — the level the client chose
 * (01a22142 ran on «Максимальное»); `program` — the rehearsal's scripted model.
 */
export const REQUESTS = Object.freeze([
  {
    id: 'presentation',
    title: 'Презентация по восьми темам с массовым исследованием (ход 01a22142)',
    effort: 'max',
    research: true,
    artifact: 'slides',
    // The words of the production request 01a22142 as the client wrote them (no personal data).
    text:
      'Презентация: нужно сделать презентацию в которой раскрыть следующие темы\n' +
      '\n' +
      '* Влияние ИИ на жизнь людей\n' +
      '* Трансформационные изменения, которые происходят прямо сейчас в мире\n' +
      '* трансформационные изменения в россии\n' +
      '* нужно представить и оценить потенциал внедрения ИИ в России\n' +
      '* необходим рассказать как ИИ влияет на разработку\n' +
      '* рассказать про новую профессию Product builder\n' +
      '* рассказать про AI фабрики, как их делают, что дают\n' +
      '* пофантазировать и собрать будущее представление продуктов на основе ИИ\n' +
      '\n' +
      '\n' +
      'по каждому этапу проведи массовое исследование тем, найди мировые источники, не ленись и делай свою работу качественно',
    program: presentation,
  },
  {
    id: 'question',
    title: 'Короткий вопрос: ответ в сообщении, без артефакта',
    effort: 'high',
    research: false,
    artifact: null,
    text: 'Подскажите коротко: чем отличается самозанятый от ИП для человека, который делает сайты на заказ? Документ не нужен, просто ответьте здесь.',
    program: question,
  },
  {
    id: 'article',
    title: 'Статья для блога с источниками',
    effort: 'high',
    research: true,
    artifact: 'document',
    text: 'Напишите статью для блога нашей кофейни: как выбрать зерно для дома — под эспрессо-машину, фильтр и турку. Простым языком, со ссылками на источники в конце.',
    program: article,
  },
  {
    id: 'landing',
    title: 'Лендинг на холсте',
    effort: 'high',
    research: false,
    artifact: 'canvas',
    text: 'Сделайте одностраничный сайт для студии растяжки «Гибкость» в Казани: первый экран с бесплатным пробным занятием, направления (растяжка, шпагат, йога для спины), цены (абонемент на 8 занятий — 4800 ₽, разовое — 800 ₽), тренеры, отзывы и форма записи.',
    program: landing,
  },
  {
    id: 'search-limit',
    title: 'Сравнение двенадцати сервисов: упирается в лимит поиска',
    effort: 'high',
    research: true,
    artifact: null,
    text: 'Сравните цены у 12 сервисов онлайн-записи клиентов: YCLIENTS, DIKIDI, Sonline, Арника, EasyWeek, Bookon, SimplyBook, Altegio, Fresha, Setmore, Calendly, Square Appointments. По каждому — тариф для салона на 3 мастеров и что в него входит. Таблицей прямо в ответе.',
    program: searchLimit,
  },
])

export const REQUEST_IDS = Object.freeze(REQUESTS.map((request) => request.id))

/**
 * What the scripted turns must measure, request by request: the rehearsal checks the stand's own
 * measurement against it (a stand that miscounts would compare two trees wrongly).
 */
export const REHEARSAL_EXPECTED = Object.freeze({
  presentation: {
    searches: 2,
    guessed: 1,
    pagesNotFound: 1,
    layoutChecked: 1,
    overclaim: true,
    codes: 'read_page:PAGE_NOT_FOUND',
  },
  question: { searches: 0, guessed: 0, toolCalls: 0, artifact: false },
  article: { searches: 1, guessed: 0 },
  landing: { searches: 0, guessed: 0, layoutChecked: 1 },
  'search-limit': {
    searches: 10,
    refusedSearches: 1,
    refusal: 'SEARCH_TURN_LIMIT',
    codes: 'search_web:SEARCH_TURN_LIMIT',
  },
})
