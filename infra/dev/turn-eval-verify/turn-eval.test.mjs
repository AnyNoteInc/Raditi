// The pure parts of verify:turn-eval (apps/core/scripts/verify-turn-eval*): the recorded web, the
// measurement of a turn, the comparison of two summaries and the options. `pnpm test:infra`.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { evalOptions, LIVE_CAP, TURN_STEPS } from '../../../apps/core/scripts/verify-turn-eval.mjs'
import {
  matchSearch,
  normalUrl,
  pageAddress,
  yandexAnswer,
} from '../../../apps/core/scripts/verify-turn-eval/fixtures.mjs'
import {
  guessedUrls,
  layoutOf,
  overclaimOf,
  searchesOf,
  toolsOf,
} from '../../../apps/core/scripts/verify-turn-eval/metrics.mjs'
import { compareLines } from '../../../apps/core/scripts/verify-turn-eval/report.mjs'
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
  assert.deepEqual(Object.keys(REHEARSAL_EXPECTED), REQUEST_IDS)
})
