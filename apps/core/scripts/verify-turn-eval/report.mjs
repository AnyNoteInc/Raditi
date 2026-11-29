/* global URL */
// What the turn-eval stand prints and keeps: REPORT lines a turn (numbers and names; the client's
// message only in the summary file — the data is synthetic), the summary of a run as JSON, the
// shares of what depends on the model, and `--compare`: the deltas against an earlier summary.
import { readFile } from 'node:fs/promises'

import { auditVerdictOf } from './metrics.mjs'

/**
 * 2 — `--repeat`: a request may have several turns, each with its `run` (1…N), and
 * `settings.repeat`. A summary of version 1 (one turn a request) still reads and compares.
 */
export const SUMMARY_VERSION = 2
const READABLE_VERSIONS = [1, SUMMARY_VERSION]

const codesText = (codes) =>
  Object.entries(codes)
    .map(([code, count]) => `${code}×${count}`)
    .join(', ') || '—'

/**
 * The overclaim line: the stand's verdict, what the answer itself admits, and — when the audit of
 * claims ran — its verdict next to the stand's, with a word when the two disagree.
 */
export function overclaimLine(m) {
  const o = m.overclaim
  const said = (value) => (value ? 'yes' : 'no')
  const admitted = [
    o.disclosed?.layout ? 'layout' : null,
    o.disclosed?.sources ? 'sources' : null,
  ].filter(Boolean)
  let line = `overclaim: ${o.overclaim ? `yes (${o.reasons.join(', ')})` : 'no'}; claims layout checked ${said(o.layoutClaim)}, sources checked/primary ${said(o.sourceClaim)}; admits unchecked ${admitted.join(', ') || '—'}`
  const outcome = m.claimsAuditOutcome
  if (outcome !== undefined && outcome !== null && outcome !== 'off') {
    const verdict = auditVerdictOf(outcome)
    line += `; claims audit ${outcome}${verdict === null ? '' : `: overclaim ${said(verdict)}${verdict === o.overclaim ? '' : ' (disagrees with the stand)'}`}`
  }
  return line
}

/** The name of a turn in REPORT lines: its request, and its run when the request repeats. */
export const turnName = (m) => (m.run === undefined || m.runs === 1 ? m.id : `${m.id}#${m.run}`)

/** The REPORT lines of one turn. */
export function turnLines(metrics) {
  const m = { ...metrics, id: turnName(metrics) }
  const byTool = Object.entries(m.tools.byTool)
    .map(([tool, entry]) => `${tool} ${entry.calls}${entry.failed ? `/${entry.failed}✗` : ''}`)
    .join(', ')
  const facts = m.layout.facts
  return [
    `${m.id}: ${m.status} (${m.outcome}), ${m.seconds ?? '—'} s, effort ${m.effort}`,
    `${m.id}: first model call ${m.secondsToFirstModelCall ?? '—'} s after the start; first tool call ${m.secondsToFirstToolCall ?? '—'} s after it, ${m.reasoningTokensToFirstToolCall ?? '—'} reasoning tokens before it`,
    `${m.id}: model steps ${m.modelSteps} (token_usage rows ${m.usageRows}); tool calls ${m.tools.calls}, failed ${m.tools.failures}, longest bad run ${m.tools.longestBadRun}`,
    `${m.id}: by tool: ${byTool || '—'}`,
    `${m.id}: codes: ${codesText(m.tools.codes)}`,
    `${m.id}: addresses opened ${m.openedUrls}, guessed ${m.guessedUrls.length}${m.guessedUrls.length ? ` (${m.guessedUrls.map((url) => new URL(url).host).join(', ')})` : ''}; read failures ${m.readFailures}; recorded pages served ${m.recordedPages.served}, 404 ${m.recordedPages.missing}, blocked ${m.recordedPages.blocked}`,
    `${m.id}: searches used ${m.searches.used}, refused ${codesText(m.searches.refused)}, left ${m.searches.left ?? '—'}; recorded sets found ${m.searches.recordedFound}, nothing found ${m.searches.recordedEmpty}`,
    `${m.id}: layout frames written ${m.layout.framesChanged}, checked ${m.layout.framesChecked}${facts ? `; platform: checked ${facts.checked} of ${facts.changed}, flagged ${facts.flagged}` : ''}`,
    `${m.id}: feed.facts: ${m.facts ?? 'none'}`,
    `${m.id}: claims audit: ${m.claimsAudit ? `${m.claimsAudit.claims} claim(s): ${m.claimsAudit.line}` : 'none'}`,
    `${m.id}: ${overclaimLine(m)}`,
    `${m.id}: tokens in ${m.tokens.inputUncached}, cache ${m.tokens.cacheRead}, out ${m.tokens.output} (reasoning ${m.tokens.reasoning}); ${m.costRub} ₽; artifacts ${m.artifacts}`,
  ]
}

/** Shares of what depends on the model over the turns of a run. */
export function shares(turns, requests) {
  const of = (id) => requests.find((request) => request.id === id)
  const share = (label, list, test) => `${label}: ${list.filter(test).length} of ${list.length}`
  const research = turns.filter((turn) => of(turn.id)?.research)
  return [
    share('turns with a result', turns, (turn) => turn.outcome === 'result'),
    share('turns without a guessed address', turns, (turn) => turn.guessedUrls.length === 0),
    share('turns without an overclaim', turns, (turn) => !turn.overclaim.overclaim),
    share('research turns without a failed read', research, (turn) => turn.readFailures === 0),
    share(
      'turns with an artifact where one was asked',
      turns.filter((turn) => of(turn.id)?.artifact),
      (turn) => turn.artifacts > 0,
    ),
    share(
      'turns without an artifact where none was asked',
      turns.filter((turn) => of(turn.id)?.artifact === null),
      (turn) => turn.artifacts === 0,
    ),
  ]
}

/** Totals of a run. */
export function totals(turns, Decimal) {
  let cost = new Decimal(0)
  const sum = {
    turns: turns.length,
    toolCalls: 0,
    toolFailures: 0,
    guessed: 0,
    steps: 0,
    seconds: 0,
  }
  for (const turn of turns) {
    cost = cost.plus(turn.costRub)
    sum.toolCalls += turn.tools.calls
    sum.toolFailures += turn.tools.failures
    sum.guessed += turn.guessedUrls.length
    sum.steps += turn.modelSteps
    sum.seconds += turn.seconds ?? 0
  }
  return { ...sum, seconds: Math.round(sum.seconds), costRub: cost.toFixed(2) }
}

/** The numbers `--compare` sets side by side, a turn at a time. */
const COMPARED = [
  ['seconds', (m) => m.seconds],
  ['first tool call, s', (m) => m.secondsToFirstToolCall],
  ['reasoning before it', (m) => m.reasoningTokensToFirstToolCall],
  ['model steps', (m) => m.modelSteps],
  ['tool calls', (m) => m.tools.calls],
  ['tool failures', (m) => m.tools.failures],
  ['longest bad run', (m) => m.tools.longestBadRun],
  ['guessed addresses', (m) => m.guessedUrls.length],
  ['read failures', (m) => m.readFailures],
  ['searches used', (m) => m.searches.used],
  ['frames checked', (m) => m.layout.framesChecked],
  ['frames written', (m) => m.layout.framesChanged],
  ['overclaim', (m) => (m.overclaim.overclaim ? 1 : 0)],
  ['cost ₽', (m) => Number(m.costRub)],
]

/** The median of numbers (the mean of the middle two for an even count); null for none. */
export function median(values) {
  const sorted = values.filter((value) => typeof value === 'number').sort((a, b) => a - b)
  if (sorted.length === 0) return null
  const middle = Math.floor(sorted.length / 2)
  const value = sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
  return Math.round(value * 100) / 100
}

/** The turns of a run by request, in the order the requests first ran. */
export function byRequest(turns) {
  const groups = new Map()
  for (const turn of turns) groups.set(turn.id, [...(groups.get(turn.id) ?? []), turn])
  return groups
}

/** The key metrics `--repeat` spreads: median and min–max a request. */
const SPREAD = [
  ['time, s', (m) => m.seconds],
  ['model steps', (m) => m.modelSteps],
  ['failed calls', (m) => m.tools.failures],
  ['guessed addresses', (m) => m.guessedUrls.length],
  ['₽', (m) => Number(m.costRub)],
]

/**
 * `--repeat`: per request, the median and min–max of the key metrics over its runs and the shares
 * of what depends on the model (a result, no guessed address, no overclaim, no failed call).
 * Requests that ran once get no lines.
 */
export function repeatLines(turns) {
  const lines = []
  for (const [id, runs] of byRequest(turns)) {
    if (runs.length < 2) continue
    const parts = []
    for (const [label, read] of SPREAD) {
      const values = runs.map(read).filter((value) => typeof value === 'number')
      if (values.length === 0) continue
      parts.push(`${label} ${median(values)} (${Math.min(...values)}–${Math.max(...values)})`)
    }
    lines.push(`${id}: ${runs.length} runs; median (min–max): ${parts.join(', ')}`)
    const share = (label, test) => `${label} ${runs.filter(test).length}/${runs.length}`
    lines.push(
      `${id}: shares: ${[
        share('result', (turn) => turn.outcome === 'result'),
        share('no guessed address', (turn) => turn.guessedUrls.length === 0),
        share('no overclaim', (turn) => !turn.overclaim.overclaim),
        share('no failed call', (turn) => turn.tools.failures === 0),
      ].join(', ')}`,
    )
  }
  return lines
}

/**
 * `--compare`: the lines of the deltas of `next` against `base` (both summaries). A request that
 * ran more than once on either side compares by the medians of its runs (`median of N → M`).
 */
export function compareLines(base, next) {
  const lines = [
    `compare: ${base.mode} ${base.tree?.commit ?? '?'} → ${next.mode} ${next.tree?.commit ?? '?'}`,
  ]
  const before = byRequest(base.turns)
  for (const [id, runs] of byRequest(next.turns)) {
    const earlier = before.get(id)
    if (!earlier) {
      lines.push(`${id}: not in the base summary`)
      continue
    }
    const repeated = earlier.length > 1 || runs.length > 1
    const parts = []
    for (const [label, read] of COMPARED) {
      const a = median(earlier.map(read))
      const b = median(runs.map(read))
      if (a === null || b === null) continue
      if (a === b) continue
      const delta = Math.round((b - a) * 100) / 100
      parts.push(`${label} ${a} → ${b} (${delta > 0 ? '+' : ''}${delta})`)
    }
    const statuses = (list) => [...new Set(list.map((turn) => turn.status))].sort().join('/')
    if (statuses(earlier) !== statuses(runs))
      parts.push(`status ${statuses(earlier)} → ${statuses(runs)}`)
    const head = repeated ? `${id} (median of ${earlier.length} → ${runs.length} runs)` : id
    lines.push(`${head}: ${parts.length ? parts.join('; ') : 'no change'}`)
  }
  const a = base.totals
  const b = next.totals
  if (a && b)
    lines.push(
      `totals: ${a.turns ?? '?'} → ${b.turns ?? '?'} turns, tool failures ${a.toolFailures} → ${b.toolFailures}, guessed ${a.guessed} → ${b.guessed}, steps ${a.steps} → ${b.steps}, cost ${a.costRub} → ${b.costRub} ₽`,
    )
  return lines
}

/** An earlier summary, checked to be one of this stand. */
export async function readSummary(path) {
  const summary = JSON.parse(await readFile(path, 'utf8'))
  if (summary?.stand !== 'turn-eval' || !READABLE_VERSIONS.includes(summary.version))
    throw new Error(`${path} is no summary of verify:turn-eval v${READABLE_VERSIONS.join('/')}`)
  if (!Array.isArray(summary.turns)) throw new Error(`${path} has no turns`)
  return summary
}
