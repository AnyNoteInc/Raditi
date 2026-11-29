/* global URL */
// What the turn-eval stand prints and keeps: REPORT lines a turn (numbers and names; the client's
// message only in the summary file — the data is synthetic), the summary of a run as JSON, the
// shares of what depends on the model, and `--compare`: the deltas against an earlier summary.
import { readFile } from 'node:fs/promises'

export const SUMMARY_VERSION = 1

const codesText = (codes) =>
  Object.entries(codes)
    .map(([code, count]) => `${code}×${count}`)
    .join(', ') || '—'

/** The REPORT lines of one turn. */
export function turnLines(metrics) {
  const m = metrics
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
    `${m.id}: overclaim: ${m.overclaim.overclaim ? `yes (${m.overclaim.reasons.join(', ')})` : 'no'}; claims layout checked ${m.overclaim.layoutClaim ? 'yes' : 'no'}, sources checked/primary ${m.overclaim.sourceClaim ? 'yes' : 'no'}`,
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

/** `--compare`: the lines of the deltas of `next` against `base` (both summaries). */
export function compareLines(base, next) {
  const lines = [
    `compare: ${base.mode} ${base.tree?.commit ?? '?'} → ${next.mode} ${next.tree?.commit ?? '?'}`,
  ]
  for (const turn of next.turns) {
    const before = base.turns.find((each) => each.id === turn.id)
    if (!before) {
      lines.push(`${turn.id}: not in the base summary`)
      continue
    }
    const parts = []
    for (const [label, read] of COMPARED) {
      const a = read(before)
      const b = read(turn)
      if (a === null || b === null || a === undefined || b === undefined) continue
      if (a === b) continue
      const delta = Math.round((b - a) * 100) / 100
      parts.push(`${label} ${a} → ${b} (${delta > 0 ? '+' : ''}${delta})`)
    }
    if (before.status !== turn.status) parts.push(`status ${before.status} → ${turn.status}`)
    lines.push(`${turn.id}: ${parts.length ? parts.join('; ') : 'no change'}`)
  }
  const a = base.totals
  const b = next.totals
  if (a && b)
    lines.push(
      `totals: tool failures ${a.toolFailures} → ${b.toolFailures}, guessed ${a.guessed} → ${b.guessed}, steps ${a.steps} → ${b.steps}, cost ${a.costRub} → ${b.costRub} ₽`,
    )
  return lines
}

/** An earlier summary, checked to be one of this stand. */
export async function readSummary(path) {
  const summary = JSON.parse(await readFile(path, 'utf8'))
  if (summary?.stand !== 'turn-eval' || summary.version !== SUMMARY_VERSION)
    throw new Error(`${path} is no summary of verify:turn-eval v${SUMMARY_VERSION}`)
  if (!Array.isArray(summary.turns)) throw new Error(`${path} has no turns`)
  return summary
}
