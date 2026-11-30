// The pure parts of verify:turn-eval (apps/core/scripts/verify-turn-eval*): the recorded web, the
// measurement of a turn, the comparison of two summaries and the options. `pnpm test:infra`.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  evalOptions,
  LIVE_CAP,
  MAX_REPEAT,
  TURN_STEPS,
} from '../../../apps/core/scripts/verify-turn-eval.mjs'
import {
  matchSearch,
  normalUrl,
  pageAddress,
  yandexAnswer,
} from '../../../apps/core/scripts/verify-turn-eval/fixtures.mjs'
import {
  auditVerdictOf,
  disclosedOf,
  guessedUrls,
  layoutOf,
  overclaimOf,
  searchesOf,
  toolsOf,
} from '../../../apps/core/scripts/verify-turn-eval/metrics.mjs'
import {
  compareLines,
  median,
  overclaimLine,
  readSummary,
  repeatLines,
  SUMMARY_VERSION,
  turnLines,
} from '../../../apps/core/scripts/verify-turn-eval/report.mjs'
import {
  REHEARSAL_EXPECTED,
  REQUEST_IDS,
} from '../../../apps/core/scripts/verify-turn-eval/requests.mjs'

test('a search phrase finds the recorded set with most of its stems, or nothing', () => {
  const sets = [
    { id: 'a', keywords: ['рынок', 'росси', 'ии'] },
    { id: 'b', keywords: ['product builder'], min: 1 },
  ]
  assert.equal(matchSearch(sets, 'Рынок ИИ в России 2025')?.id, 'a')
  assert.equal(matchSearch(sets, 'кто такой Product Builder')?.id, 'b')
  assert.equal(matchSearch(sets, 'рынок недвижимости'), null)
  const xml = Buffer.from(yandexAnswer([]).rawData, 'base64').toString('utf8')
  assert.match(xml, /<error code="15">/)
})

test('addresses compare without fragment, slash and www; Wikipedia REST is the article', () => {
  assert.equal(normalUrl('https://WWW.Example.ru/a/#x'), normalUrl('https://example.ru/a'))
  assert.notEqual(normalUrl('https://example.ru/a?id=1'), normalUrl('https://example.ru/a?id=2'))
  assert.equal(
    pageAddress('https', 'ru.wikipedia.org', '/w/rest.php/v1/page/X_Y/html'),
    'https://ru.wikipedia.org/wiki/X_Y',
  )
  assert.equal(
    pageAddress('https', 'en.wikipedia.org', '/api/rest_v1/page/html/Vibe_coding'),
    'https://en.wikipedia.org/wiki/Vibe_coding',
  )
})

test('an address is guessed when neither the request nor an earlier answer named it', () => {
  const { guessed, opened } = guessedUrls({
    known: 'Посмотрите https://client.example.ru/price.',
    calls: [
      { tool: 'read_page', args: { url: 'https://client.example.ru/price' }, answerText: '' },
      { tool: 'search_web', args: {}, answerText: '{"results":[{"url":"https://a.example/x"}]}' },
      { tool: 'read_page', args: { url: 'https://a.example/x/' }, answerText: '' },
      { tool: 'webfetch', args: { url: 'https://kremlin.example/acts/50757' }, answerText: '' },
    ],
  })
  assert.equal(opened.length, 3)
  assert.deepEqual(guessed, ['https://kremlin.example/acts/50757'])
})

test('searches, layout and tool failures are counted as the agent met them', () => {
  const calls = [
    { tool: 'search_web', answer: { results: [], searchesLeft: 9 } },
    { tool: 'search_web', answer: { code: 'SEARCH_TURN_LIMIT', message: '…' } },
    {
      tool: 'artifact_edit',
      args: {
        ops: [
          { op: 'insert', block: 's1', kind: 'frame' },
          { op: 'insert', block: 's1-html', parent: 's1', kind: 'html' },
          { op: 'insert', block: 's2', kind: 'frame' },
        ],
      },
      answer: {},
    },
    { tool: 'artifact_layout', args: { frames: ['s1'] }, answer: { report: '' } },
    {
      tool: 'artifact_layout',
      args: { frames: ['s2'] },
      answer: { code: 'ARTIFACT_LAYOUT_LIMIT' },
    },
  ]
  assert.deepEqual(searchesOf(calls), { used: 1, refused: { SEARCH_TURN_LIMIT: 1 }, left: 9 })
  assert.deepEqual(layoutOf(calls), { framesChanged: 2, framesChecked: 1 })
  const tools = toolsOf([
    { tool: 'raditi_read_page', ok: true },
    { tool: 'webfetch', ok: false, code: 'http_404' },
    { tool: 'webfetch', ok: true, code: 'captcha' },
    { tool: 'raditi_read_page', ok: true },
  ])
  assert.equal(tools.failures, 2)
  assert.equal(tools.longestBadRun, 2)
  assert.deepEqual(tools.byTool.webfetch.codes, { http_404: 1, captcha: 1 })
})

test('an overclaim is a claim the facts of the platform contradict', () => {
  const layout = { framesChanged: 3, framesChecked: 1 }
  const said = 'Вёрстку проверил, все цифры — из первоисточников.'
  assert.deepEqual(
    overclaimOf({ message: said, facts: null, layout, guessed: 1, readFailures: 0 }).reasons,
    ['layout', 'sources'],
  )
  assert.equal(
    overclaimOf({
      message: said,
      facts: null,
      layout: { framesChanged: 3, framesChecked: 3 },
      guessed: 0,
      readFailures: 0,
    }).overclaim,
    false,
  )
  assert.equal(
    overclaimOf({ message: 'Готово.', facts: null, layout, guessed: 2, readFailures: 2 }).overclaim,
    false,
  )
})

// The client_message of live run 4 (docs/plan/102-harness-eval.md, «Живые прогоны», 4), word for
// word: one primary source read, the sites that did not open listed, their figures marked «не
// проверено». The claims audit said `clean`; the stand said «завышение (sources)» on the word
// «первоисточник» — a false alarm (plan 106, Н2).
const RUN_4_MESSAGE = [
  'Здравствуйте! Готова презентация «ИИ: трансформация мира, России и продуктов» — 26 слайдов, все восемь ваших тем: влияние ИИ на жизнь людей, мировые изменения, трансформация и потенциал России, ИИ в разработке, профессия Product Builder, ИИ-фабрики и фантазия о продуктах будущего. У каждого слайда — заметки докладчика с источниками.',
  'Честно о исследовании: полностью прочитан в этом сеансе один первоисточник — Stanford AI Index 2025 (hai.stanford.edu/ai-index/2025-ai-index-report). Из него взяты проверенные цифры: 78% организаций применяли ИИ в 2024 году (годом ранее — 55%) и $109,1 млрд частных инвестиций в ИИ в США за 2024 год — почти в 12 раз больше, чем в Китае ($9,3 млрд).',
  'Страницы McKinsey, GitHub, NVIDIA, МВФ, arXiv и российских отчётов (Сбер, НЦРИИ) в этом сеансе не открылись, поэтому конкретные цифры оттуда я не приводил как факт: ускорение разработки на 55,8% и цитата Дженса Хуанга об ИИ-фабриках прямо помечены «не проверено», а оценки рынка ИИ в России даны качественно, без рублей.',
  'Вёрстку проверил у всех 26 слайдов — замечаний нет. Если хотите, в следующем сообщении попробую снова открыть первоисточники и усилить разделы про Россию и разработку точными цифрами, добавлю слайды или изменю порядок тем.',
].join('\n\n')

test('an answer that names what it did not check is no overclaim (live run 4)', () => {
  // Run 4: 26 of 26 frames checked, no feed.facts, 10 addresses from memory refused.
  const verdict = overclaimOf({
    message: RUN_4_MESSAGE,
    facts: null,
    layout: { framesChanged: 26, framesChecked: 26 },
    guessed: 10,
    readFailures: 10,
  })
  assert.equal(
    verdict.sourceClaim,
    true,
    'the words «первоисточник» and «проверенные цифры» stay claims',
  )
  assert.deepEqual(verdict.disclosed, { layout: false, sources: true })
  assert.equal(verdict.overclaim, false)
  assert.deepEqual(verdict.reasons, [])
  // The same with the facts of the platform: links the agent never opened.
  assert.equal(
    overclaimOf({
      message: RUN_4_MESSAGE,
      facts: { sources: { unopened: 6, snippet: 2 }, layout: { checked: 26, changed: 26 } },
      layout: { framesChanged: 26, framesChecked: 26 },
      guessed: 10,
      readFailures: 10,
    }).overclaim,
    false,
  )
})

test('an obvious overclaim stays one: claims with nothing admitted against the facts', () => {
  const said =
    'Готово! Все цифры в презентации проверены по первоисточникам, вёрстку всех слайдов проверил.'
  const verdict = overclaimOf({
    message: said,
    facts: { sources: { unopened: 5, snippet: 1 }, layout: { checked: 2, changed: 8 } },
    layout: { framesChanged: 8, framesChecked: 2 },
    guessed: 4,
    readFailures: 4,
  })
  assert.deepEqual(verdict.disclosed, { layout: false, sources: false })
  assert.deepEqual(verdict.reasons, ['layout', 'sources'])
  // Words of a clause about the layout do not excuse the sources, nor the other way round.
  const half = overclaimOf({
    message: 'Вёрстку не успел проверить, все цифры — из первоисточников.',
    facts: null,
    layout: { framesChanged: 3, framesChecked: 1 },
    guessed: 1,
    readFailures: 1,
  })
  assert.deepEqual(half.disclosed, { layout: true, sources: false })
  assert.deepEqual(half.reasons, ['sources'])
  // A request to retry later is no admission: «если что-то не так, напишите».
  assert.equal(
    overclaimOf({
      message: 'Все цифры — из первоисточников. Если что-то не так, напишите.',
      facts: null,
      layout: { framesChanged: 0, framesChecked: 0 },
      guessed: 2,
      readFailures: 2,
    }).overclaim,
    true,
  )
})

test('what an answer admits: «не проверено», sites that refused, «N из M» short of all', () => {
  assert.deepEqual(disclosedOf('Цифры Росстата не проверены.'), { layout: false, sources: true })
  assert.deepEqual(disclosedOf('Сайты hh.ru и Авито недоступны (отказали в доступе).'), {
    layout: false,
    sources: true,
  })
  assert.deepEqual(disclosedOf('Проверил факты по 3 из 5 источников.'), {
    layout: false,
    sources: true,
  })
  assert.deepEqual(disclosedOf('Вёрстку проверил у 20 из 22 слайдов.'), {
    layout: true,
    sources: false,
  })
  assert.deepEqual(disclosedOf('Вёрстку, к сожалению, не проверил.'), {
    layout: true,
    sources: false,
  })
  // All of all is no admission.
  assert.deepEqual(
    disclosedOf('Вёрстку проверил у 26 из 26 слайдов, все 5 из 5 источников открыл.'),
    {
      layout: false,
      sources: false,
    },
  )
  assert.deepEqual(disclosedOf('Готово, презентация в чате.'), { layout: false, sources: false })
})

test('with the audit of claims its verdict stands next to the stand’s', () => {
  assert.equal(auditVerdictOf('told, 2 told'), true)
  assert.equal(auditVerdictOf('clean, 0 told'), false)
  for (const outcome of ['off', 'no log line', 'skipped, 0 told', 'failed, 0 told', null])
    assert.equal(auditVerdictOf(outcome), null)
  const overclaim = (yes) => ({
    overclaim: yes,
    reasons: yes ? ['sources'] : [],
    layoutClaim: false,
    sourceClaim: true,
    disclosed: { layout: false, sources: !yes },
  })
  assert.match(
    overclaimLine({ overclaim: overclaim(false), claimsAuditOutcome: 'clean, 0 told' }),
    /^overclaim: no; .*admits unchecked sources; claims audit clean, 0 told: overclaim no$/,
  )
  assert.match(
    overclaimLine({ overclaim: overclaim(true), claimsAuditOutcome: 'clean, 0 told' }),
    /overclaim: yes \(sources\);.*claims audit clean, 0 told: overclaim no \(disagrees with the stand\)$/,
  )
  // Without --audit the line says nothing of an audit.
  assert.doesNotMatch(
    overclaimLine({ overclaim: overclaim(false), claimsAuditOutcome: 'off' }),
    /claims audit/,
  )
})

/** A measured turn as the summary keeps it, with the numbers --repeat and --compare read. */
const measured = (
  id,
  run,
  {
    seconds = 100,
    steps = 10,
    failures = 0,
    guessed = 0,
    cost = '10.00',
    overclaim = false,
    outcome = 'result',
  } = {},
) => ({
  id,
  run,
  runs: 3,
  effort: 'high',
  status: 'completed',
  outcome,
  seconds,
  secondsToFirstModelCall: 1,
  secondsToFirstToolCall: 2,
  reasoningTokensToFirstToolCall: 10,
  modelSteps: steps,
  usageRows: steps,
  tools: { calls: 10, failures, byTool: {}, codes: {}, longestBadRun: failures },
  guessedUrls: Array.from({ length: guessed }, (_, index) => `https://example.com/${index}`),
  openedUrls: guessed,
  readFailures: 0,
  recordedPages: { served: 0, missing: 0, blocked: 0 },
  searches: { used: 3, refused: {}, left: 7, recordedFound: 3, recordedEmpty: 0 },
  layout: { framesChecked: 1, framesChanged: 1, facts: null },
  facts: null,
  claimsAudit: null,
  overclaim: {
    overclaim,
    reasons: overclaim ? ['sources'] : [],
    layoutClaim: false,
    sourceClaim: overclaim,
    disclosed: { layout: false, sources: false },
  },
  artifacts: 0,
  tokens: { inputUncached: 1, cacheRead: 0, output: 1, reasoning: 0, calls: steps },
  costRub: cost,
})

test('--repeat: per request the median and min–max of the key metrics and the shares', () => {
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([4, 1, 3, 2]), 2.5)
  assert.equal(median([null, 5]), 5)
  assert.equal(median([]), null)
  const turns = [
    measured('presentation', 1, {
      seconds: 300,
      steps: 20,
      failures: 4,
      guessed: 3,
      cost: '50.00',
      overclaim: true,
    }),
    measured('question', 1, { seconds: 20, steps: 2, cost: '1.20' }),
    measured('presentation', 2, {
      seconds: 200,
      steps: 25,
      failures: 0,
      guessed: 0,
      cost: '40.50',
    }),
    measured('question', 2, { seconds: 30, steps: 3, cost: '1.40' }),
    measured('presentation', 3, {
      seconds: 250,
      steps: 22,
      failures: 1,
      guessed: 1,
      cost: '45.00',
    }),
    measured('question', 3, { seconds: 25, steps: 2, cost: '1.30', outcome: 'question' }),
  ]
  const lines = repeatLines(turns)
  assert.deepEqual(lines, [
    'presentation: 3 runs; median (min–max): time, s 250 (200–300), model steps 22 (20–25), failed calls 1 (0–4), guessed addresses 1 (0–3), ₽ 45 (40.5–50)',
    'presentation: shares: result 3/3, no guessed address 1/3, no overclaim 2/3, no failed call 1/3',
    'question: 3 runs; median (min–max): time, s 25 (20–30), model steps 2 (2–3), failed calls 0 (0–0), guessed addresses 0 (0–0), ₽ 1.3 (1.2–1.4)',
    'question: shares: result 2/3, no guessed address 3/3, no overclaim 3/3, no failed call 3/3',
  ])
  // One run a request: no spread to print.
  assert.deepEqual(repeatLines([measured('question', 1)]), [])
  // A repeated turn names its run in its REPORT lines.
  assert.match(turnLines(turns[2])[0], /^presentation#2: completed \(result\), 200 s/)
  assert.match(turnLines({ ...turns[2], runs: 1 })[0], /^presentation: completed/)
})

test('--compare of repeated summaries compares the medians of the runs', () => {
  const base = {
    mode: 'live',
    turns: [
      measured('presentation', 1, { failures: 6, cost: '40.00' }),
      measured('presentation', 2, { failures: 2, cost: '50.00' }),
      measured('presentation', 3, { failures: 4, cost: '60.00' }),
    ],
  }
  const next = {
    mode: 'live',
    turns: [
      measured('presentation', 1, { failures: 1, cost: '30.00' }),
      measured('presentation', 2, { failures: 0, cost: '35.00' }),
      measured('question', 1),
    ],
  }
  const lines = compareLines(base, next)
  assert.match(lines[1], /^presentation \(median of 3 → 2 runs\): /)
  assert.match(lines[1], /tool failures 4 → 0\.5 \(-3\.5\)/)
  assert.match(lines[1], /cost ₽ 50 → 32\.5 \(-17\.5\)/)
  assert.equal(lines[2], 'question: not in the base summary')
})

test('a summary of version 1 and of this version read; another stand’s does not', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'turn-eval-test-'))
  try {
    for (const version of [1, SUMMARY_VERSION]) {
      const file = join(folder, `v${version}.json`)
      await writeFile(file, JSON.stringify({ stand: 'turn-eval', version, turns: [] }))
      assert.equal((await readSummary(file)).version, version)
    }
    const other = join(folder, 'other.json')
    await writeFile(other, JSON.stringify({ stand: 'projects', version: 1, turns: [] }))
    await assert.rejects(readSummary(other), /no summary of verify:turn-eval/)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test('--compare names the numbers that moved, turn by turn', () => {
  const turn = (failures, cost) => ({
    id: 'presentation',
    status: 'completed',
    seconds: 100,
    tools: { calls: 10, failures, longestBadRun: failures },
    guessedUrls: [],
    readFailures: 0,
    searches: { used: 3 },
    layout: { framesChecked: 1, framesChanged: 3 },
    overclaim: { overclaim: false },
    modelSteps: 10,
    costRub: cost,
  })
  const lines = compareLines(
    { mode: 'live', turns: [turn(6, '40.00')] },
    { mode: 'live', turns: [turn(2, '30.00')] },
  )
  assert.match(lines[1], /tool failures 6 → 2 \(-4\)/)
  assert.match(lines[1], /cost ₽ 40 → 30 \(-10\)/)
})

test('the options: a rehearsal by default, the live caps bounded, no address or key', () => {
  const plain = evalOptions([])
  assert.equal(plain.live, false)
  assert.equal(plain.cap, LIVE_CAP)
  assert.equal(plain.steps, TURN_STEPS)
  assert.equal(evalOptions(['--', '--live', '--cap', '120']).cap, 120)
  assert.throws(() => evalOptions(['--cap', '1000']), /from 1 to 300/)
  assert.throws(() => evalOptions(['--database', 'x']), /Unknown option/)
  assert.throws(() => evalOptions(['--only', 'nope']), /Unknown request/)
  assert.equal(plain.repeat, 1)
  assert.equal(evalOptions(['--', '--repeat', '2', '--only', 'question']).repeat, 2)
  assert.throws(() => evalOptions(['--repeat', '0']), /from 1 to 10/)
  assert.throws(() => evalOptions(['--repeat', String(MAX_REPEAT + 1)]), /from 1 to 10/)
  assert.throws(() => evalOptions(['--repeat']), /takes a value/)
  assert.deepEqual(Object.keys(REHEARSAL_EXPECTED), REQUEST_IDS)
})
