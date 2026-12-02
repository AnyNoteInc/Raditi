import { Logger } from '@nestjs/common'
import { Counter, Histogram, type Registry } from '@prometheus-io/client'
import type { PrismaClient } from '@repo/db'
import { agentOutputLimits, toolCallCodeSchema } from '@repo/domain'
import { z } from 'zod'

import { toolLabelOf } from './tool-metric-names.ts'

// What a turn did, summed up when it ends (docs/plan/101-harness-reliability.md, С6, ОН17): the
// model's steps and its largest context from token_usage, and how the tools went from the
// tool_call events of turn.output. An operator's event (`turn.audit`, never client-visible: the
// check of task_events lets only feed.* through) and histograms of core with no id in a label.
// Read by the common events alone, so every driver gives the same answer (CLAUDE.md, rule 8).
// The gateway writes token_usage with the key of the turn and no turn_id (packages/turn-keys,
// call-ledger.ts): the rows of a turn are those of its keys, `llm_keys.turn_no` of the task —
// every epoch of the turn has a key of its own — as harness-metrics.ts reads them.

/**
 * The platform's tools that bring facts of the web. A call of the driver's own page fetching is
 * known by its `host` (С1): the driver names no other tool's host, so core needs no CLI names.
 */
const researchTools: ReadonlySet<string> = new Set([
  'search_web',
  'read_page',
  'web_open',
  'web_observe',
])
/** A tool_call as the audit reads it: no input, no output and no host — only that one was named. */
export interface AuditToolCall {
  tool: string
  ok: boolean
  code?: string | undefined
  /** The call fetched a page by the driver's own means (it named a host). */
  fetched: boolean
}

/** The turn's rows of token_usage, summed up in SQL. */
export interface AuditUsage {
  steps: number
  maxContext: number
  outputTokens: number
  reasoningTokens: number
  /** Σ cost_rub as Decimal text (rule 8: no money in a float); null — no row. */
  costRub: string | null
}

export const turnAuditOutcomes = ['completed', 'failed'] as const
export type TurnAuditOutcome = (typeof turnAuditOutcomes)[number]

const count = z.number().int().min(0)
/** The payload of `turn.audit`: counts, closed codes and Decimal text, never a text of the turn. */
export const turnAuditSchema = z.strictObject({
  v: z.literal(1),
  turn: z.number().int().positive(),
  outcome: z.enum(turnAuditOutcomes),
  steps: count,
  maxContext: count,
  outputTokens: count,
  reasoningTokens: count,
  costRub: z
    .string()
    .regex(/^\d{1,8}(?:\.\d{1,10})?$/)
    .nullable(),
  toolCalls: count,
  /** Bad calls (isBadCall). */
  badCalls: count,
  /** The longest run of bad calls in a row, in the order they finished (М3). */
  longestBadRun: count,
  researchCalls: count,
  researchFailed: count,
  /** researchFailed / researchCalls, 4 digits; null — no research call. */
  researchFailedShare: z.number().min(0).max(1).nullable(),
  /** How many calls ended with each code (closed set or a platform code). */
  codes: z.record(toolCallCodeSchema, count),
})
export type TurnAudit = z.output<typeof turnAuditSchema>

/**
 * ok=false, or any code: a code is set only when a call went wrong or found nothing — an HTTP
 * error, a timeout, a CAPTCHA or an empty page (М3's soft codes), a refusal of the platform that
 * the CLI reports as a finished call (С1).
 */
export const isBadCall = (call: AuditToolCall): boolean => !call.ok || call.code !== undefined

export const isResearchCall = (call: AuditToolCall): boolean =>
  call.fetched || researchTools.has(call.tool)

/** Pure: the audit of one turn from its usage and its tool calls in the order they finished. */
export function turnAuditOf(input: {
  turn: number
  outcome: TurnAuditOutcome
  usage: AuditUsage
  calls: readonly AuditToolCall[]
}): TurnAudit {
  let badCalls = 0
  let run = 0
  let longestBadRun = 0
  let researchCalls = 0
  let researchFailed = 0
  const codes: Record<string, number> = {}
  for (const call of input.calls) {
    const bad = isBadCall(call)
    if (bad) {
      badCalls += 1
      run += 1
      longestBadRun = Math.max(longestBadRun, run)
    } else run = 0
    if (isResearchCall(call)) {
      researchCalls += 1
      if (bad) researchFailed += 1
    }
    if (call.code !== undefined) codes[call.code] = (codes[call.code] ?? 0) + 1
  }
  return turnAuditSchema.parse({
    v: 1,
    turn: input.turn,
    outcome: input.outcome,
    ...input.usage,
    toolCalls: input.calls.length,
    badCalls,
    longestBadRun,
    researchCalls,
    researchFailed,
    researchFailedShare:
      researchCalls === 0 ? null : Math.round((researchFailed / researchCalls) * 10_000) / 10_000,
    codes,
  })
}

/** A journaled tool_call as SQL hands it over: checked again, a broken row is left out. */
const callRowSchema = z.object({
  tool: z.string().min(1).max(agentOutputLimits.tool),
  ok: z.boolean(),
  code: toolCallCodeSchema.nullish(),
  fetched: z.boolean(),
})

export function auditCallsOf(rows: readonly unknown[]): AuditToolCall[] {
  const calls: AuditToolCall[] = []
  for (const row of rows) {
    const parsed = callRowSchema.safeParse(row)
    if (!parsed.success) continue
    const { tool, ok, code, fetched } = parsed.data
    calls.push({ tool, ok, ...(code ? { code } : {}), fetched })
  }
  return calls
}

/**
 * The histograms of turn audits — `outcome` is their only label — and the tool calls of the turn
 * by tool (a closed list, `other` for the rest) and result.
 */
export interface TurnAuditMetrics {
  observe(audit: TurnAudit, calls?: readonly AuditToolCall[]): void
}

export function turnAuditMetrics(registry: Registry): TurnAuditMetrics {
  const histogram = (name: string, help: string, buckets: number[]) =>
    new Histogram({ name, help, buckets, labelNames: ['outcome'], registers: [registry] })
  const steps = histogram(
    'raditi_turn_model_steps',
    'Calls of the model a finished turn made',
    [1, 2, 5, 10, 20, 40, 80, 160],
  )
  const context = histogram(
    'raditi_turn_max_context_tokens',
    'The largest input (cache reads included) of a call of the model in a finished turn',
    [16_000, 32_000, 64_000, 128_000, 256_000, 512_000, 1_000_000],
  )
  const run = histogram(
    'raditi_turn_bad_tool_run',
    'The longest run of failed or empty tool calls in a row in a finished turn',
    [0, 1, 2, 3, 5, 8, 13, 21],
  )
  const research = histogram(
    'raditi_turn_research_failed_ratio',
    'The share of research calls of a finished turn that failed or brought nothing',
    [0, 0.1, 0.25, 0.5, 0.75, 1],
  )
  const tools = new Counter({
    name: 'raditi_tool_calls_total',
    help: 'Tool calls of the agent in finished turns, by tool (known names, else other) and result',
    labelNames: ['tool', 'ok'],
    registers: [registry],
  })
  return {
    observe(audit, calls = []) {
      for (const call of calls) tools.inc({ tool: toolLabelOf(call.tool), ok: String(call.ok) })
      const labels = { outcome: audit.outcome }
      steps.observe(labels, audit.steps)
      context.observe(labels, audit.maxContext)
      run.observe(labels, audit.longestBadRun)
      if (audit.researchFailedShare !== null) research.observe(labels, audit.researchFailedShare)
    },
  }
}

/** The turn an audit is written for: the journal knows it once its ending entry is in. */
export interface TurnAuditTarget {
  taskId: string
  turnId: string
  turn: number
  outcome: TurnAuditOutcome
}

export interface TurnAuditsOptions {
  metrics?: TurnAuditMetrics | null
  logger?: Pick<Logger, 'warn'>
  /**
   * How long after the ending entry the audit reads: the gateway may still be writing the
   * usage of the last call when the turn's key is revoked.
   */
  delayMs?: number
}

const TOOL_CALLS_MAX = 20_000

/**
 * Writes `turn.audit` once a turn ended, off the turn's path: `schedule` returns at once, and a
 * failure is logged, never thrown — an audit is for the operator, the turn does not wait for it.
 */
export class TurnAudits {
  // No parameter properties: the operator's script runs this file from its TypeScript source.
  readonly #db: Pick<PrismaClient, '$queryRaw'>
  readonly #metrics: TurnAuditMetrics | null
  readonly #logger: Pick<Logger, 'warn'>
  readonly #delayMs: number

  constructor(db: Pick<PrismaClient, '$queryRaw'>, options: TurnAuditsOptions = {}) {
    this.#db = db
    this.#metrics = options.metrics ?? null
    this.#logger = options.logger ?? new Logger('TurnAudit')
    this.#delayMs = options.delayMs ?? 5_000
  }

  schedule(target: TurnAuditTarget): void {
    const run = () =>
      void this.write(target).catch((error: unknown) => {
        // The name of the error only: a database message may quote the statement's values.
        const name = error instanceof Error ? error.name : 'unknown'
        this.#logger.warn(`turn_audit failed error=${name}`)
      })
    if (this.#delayMs <= 0) run()
    else setTimeout(run, this.#delayMs).unref()
  }

  /** Computes and writes the audit; nothing when the turn has one already. true — written now. */
  async write(target: TurnAuditTarget): Promise<boolean> {
    const [usage] = await this.#db.$queryRaw<
      Array<{
        steps: number
        max_context: number | null
        output_tokens: number | null
        reasoning_tokens: number | null
        cost_rub: string | null
      }>
    >`
      SELECT count(*)::int AS steps,
        max(u.cache_read_tokens + u.input_uncached_tokens)::int AS max_context,
        sum(u.output_tokens)::int AS output_tokens,
        sum(u.reasoning_tokens)::int AS reasoning_tokens,
        sum(u.cost_rub)::text AS cost_rub
      FROM token_usage u LEFT JOIN llm_keys k ON k.id = u.key_id
      WHERE u.task_id = ${target.taskId}::uuid
        AND (u.turn_id = ${target.turnId}::uuid OR k.turn_no = ${target.turn})`
    // Only the fields the audit reads: no draft, no text and no host leaves the database.
    const rows = await this.#db.$queryRaw<Array<{ call: unknown }>>`
      SELECT jsonb_build_object('tool', o.ev->'tool', 'ok', o.ev->'ok', 'code', o.ev->'code',
        'fetched', o.ev ? 'host') AS call
      FROM task_events e
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(e.payload->'events') = 'array' THEN e.payload->'events'
        ELSE '[]'::jsonb END) WITH ORDINALITY AS o(ev, ord)
      WHERE e.turn_id = ${target.turnId}::uuid AND e.type = 'turn.output'
        AND o.ev->>'type' = 'tool_call'
      ORDER BY e.id, o.ord
      LIMIT ${TOOL_CALLS_MAX}`
    const calls = auditCallsOf(rows.map((row) => row.call))
    const audit = turnAuditOf({
      turn: target.turn,
      outcome: target.outcome,
      usage: {
        steps: usage?.steps ?? 0,
        maxContext: usage?.max_context ?? 0,
        outputTokens: usage?.output_tokens ?? 0,
        reasoningTokens: usage?.reasoning_tokens ?? 0,
        costRub: usage?.cost_rub ?? null,
      },
      calls,
    })
    const inserted = await this.#db.$queryRaw<Array<{ id: bigint }>>`
      INSERT INTO task_events (task_id, turn_id, type, payload, client_visible)
      SELECT ${target.taskId}::uuid, ${target.turnId}::uuid, 'turn.audit',
        ${JSON.stringify(audit)}::jsonb, false
      WHERE NOT EXISTS (SELECT 1 FROM task_events
        WHERE turn_id = ${target.turnId}::uuid AND type = 'turn.audit')
      RETURNING id`
    if (inserted.length === 0) return false
    this.#metrics?.observe(audit, calls)
    return true
  }
}
