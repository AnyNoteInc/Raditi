import { Counter, type Registry } from '@prometheus-io/client'
import { insertFeedEvent, type PrismaClient } from '@repo/db'
import {
  feedFactsPayloadSchema,
  feedFactsText,
  isDomainError,
  readFeedFacts,
  type LlmBackend,
} from '@repo/domain'
import { revokeQuickKey } from '@repo/turn-keys'

import type { QuickKey } from '../artifact-edits/quick-key-issuer.ts'
import { callQuickModel, QuickCallError } from '../artifact-edits/quick-llm-client.ts'
import { issueClaimsAuditKey } from './audit-key.ts'
import {
  boundedBlocks,
  claimsAuditLimits,
  claimsAuditSystem,
  claimsAuditTool,
  claimsAuditUserMessage,
  claimsOf,
  parseClaimsAuditAnswer,
  type AuditToolCall,
  type ClaimsAuditInput,
} from './audit-request.ts'

// The audit of the claims of a completed turn (docs/plan/101-harness-reliability.md, К3, ОН20):
// after the answer and the facts of the platform (С2) are in the chat, core makes one call of the
// model through the gateway of the llm role, as a quick edit does (plan 98), on the answer, the
// blocks the turn wrote, its tool log (С1) and those facts. What it finds — at most three quotes
// of the turn's own words with a closed reason — goes below the answer as a row `feed.facts` of its
// own, only when something is found. The platform pays (the key's task is not billable). Nothing
// here ever touches the turn's result: every failure is a line of the log with ids only.

/** How an audit ended, for the log and the metric. */
export type ClaimsAuditOutcome =
  'told' | 'clean' | 'skipped' | 'audited' | 'off' | 'refused' | 'timeout' | 'failed'
export const claimsAuditOutcomes: readonly ClaimsAuditOutcome[] = [
  'told',
  'clean',
  'skipped',
  'audited',
  'off',
  'refused',
  'timeout',
  'failed',
]

/**
 * `raditi_claims_audit_total{outcome}` — every audit, `told` (something found and shown), `clean`
 * (nothing found) and the rest of the closed set — and `raditi_claims_audit_claims_total`, the
 * claims shown. No ids in a label (CLAUDE.md); the ids stay in the log line.
 */
export function claimsAuditMetrics(
  registry: Registry,
): (outcome: ClaimsAuditOutcome, told: number) => void {
  const audits = new Counter({
    name: 'raditi_claims_audit_total',
    help: 'Audits of the claims of completed turns, by outcome',
    labelNames: ['outcome'],
    registers: [registry],
  })
  const claims = new Counter({
    name: 'raditi_claims_audit_claims_total',
    help: 'Claims the audit of completed turns showed below the answer',
    registers: [registry],
  })
  for (const outcome of claimsAuditOutcomes) audits.inc({ outcome }, 0)
  return (outcome, told) => {
    audits.inc({ outcome })
    if (told > 0) claims.inc(told)
  }
}

export interface ClaimsAuditKeys {
  issue: typeof issueClaimsAuditKey
  revoke(prisma: Pick<PrismaClient, '$transaction'>, keyId: string): Promise<void>
}

export interface ClaimsAuditDependencies {
  db: Pick<PrismaClient, '$queryRaw' | '$transaction' | 'taskEvent'>
  /** CLAIMS_AUDIT: off — `schedule` does nothing. */
  enabled: boolean
  /** The origin of the llm role (LLM_CONTROL_URL); null — no audit. */
  gatewayOrigin: string | null
  /** The backends of the gateway; only those that declare the platform's own calls are used. */
  backends: readonly LlmBackend[]
  logger?: { log(message: string): void; warn(message: string): void }
  /** Every audit that ran, with the claims it showed (claimsAuditMetrics). */
  onOutcome?: (outcome: ClaimsAuditOutcome, told: number) => void
  fetch?: typeof fetch
  /** The keys; the real ones by default (a test passes fakes). */
  keys?: ClaimsAuditKeys
  callMs?: number
}

type CallRow = {
  tool: unknown
  ok: unknown
  code: unknown
  host: unknown
  ms: unknown
}

const defaultKeys: ClaimsAuditKeys = { issue: issueClaimsAuditKey, revoke: revokeQuickKey }

export class ClaimsAudit {
  readonly #deps: ClaimsAuditDependencies
  readonly #pending = new Set<Promise<unknown>>()
  #stopped = false

  constructor(deps: ClaimsAuditDependencies) {
    this.#deps = deps
  }

  /**
   * After the facts of a completed turn (`TurnFacts.tell`): the audit starts and is not awaited —
   * the pass goes on, and its end never waits for the model.
   */
  schedule(taskId: string, turn: number): void {
    if (!this.#deps.enabled || this.#stopped) return
    const running = this.audit(taskId, turn)
    this.#pending.add(running)
    void running.finally(() => this.#pending.delete(running))
  }

  /** The audits under way, for a shutdown that lets them end. */
  async drain(): Promise<void> {
    await Promise.allSettled([...this.#pending])
  }

  /**
   * Nest's shutdown hook of the provider: no audit starts any more, and those under way end — each
   * is bounded by its call's timeout — so that a key is revoked rather than left to its TTL.
   */
  async onModuleDestroy(): Promise<void> {
    this.#stopped = true
    await this.drain()
  }

  /** One audit; never throws. */
  async audit(taskId: string, turn: number): Promise<ClaimsAuditOutcome> {
    const started = Date.now()
    let outcome: ClaimsAuditOutcome
    let told = 0
    try {
      const result = await this.#audit(taskId, turn)
      outcome = result.outcome
      told = result.told
    } catch (error) {
      outcome = isDomainError(error)
        ? error.code === 'QUICK_EDITS_OFF' || error.code === 'CROSS_BORDER_NOT_CLEARED'
          ? 'off'
          : 'failed'
        : 'failed'
      this.#deps.logger?.warn(
        `claims_audit_failed task=${taskId} turn=${turn} reason=${isDomainError(error) ? error.code : error instanceof Error ? error.name : 'unknown'}`,
      )
    }
    this.#deps.logger?.log(
      `claims_audit task=${taskId} turn=${turn} outcome=${outcome} told=${told} ms=${Date.now() - started}`,
    )
    try {
      this.#deps.onOutcome?.(outcome, told)
    } catch {
      // A metric never fails an audit.
    }
    return outcome
  }

  async #audit(
    taskId: string,
    turn: number,
  ): Promise<{ outcome: ClaimsAuditOutcome; told: number }> {
    const { db } = this.#deps
    const backend = this.#deps.backends.find((each) => each.platformUserAgent !== undefined)
    const route = backend?.routes.find((each) => each.method === 'POST')
    if (this.#deps.gatewayOrigin === null || !backend || !route) return { outcome: 'off', told: 0 }
    const [task] = await db.$queryRaw<{ workspaceId: string; turnId: string }[]>`
      SELECT t.workspace_id AS "workspaceId", r.id AS "turnId"
      FROM tasks t JOIN task_turns r ON r.task_id = t.id AND r.turn_no = ${turn}
      WHERE t.id = ${taskId}::uuid AND t.kind = 'chat' AND t.deleted_at IS NULL
      LIMIT 1`
    if (!task) return { outcome: 'skipped', told: 0 }
    const input = await this.#input(taskId, turn, task.turnId)
    if (input === null) return { outcome: 'skipped', told: 0 }
    const messages = [
      { role: 'system', content: claimsAuditSystem() },
      { role: 'user', content: claimsAuditUserMessage(input) },
    ]
    const estimate = Math.ceil(
      Buffer.byteLength(JSON.stringify(messages) + JSON.stringify(claimsAuditTool)) / 3,
    )
    const keys = this.#deps.keys ?? defaultKeys
    const key: QuickKey | null = await keys.issue(db, {
      workspaceId: task.workspaceId,
      taskId,
      turn,
      estimatedInputTokens: estimate,
      backends: this.#deps.backends
        .filter((each) => each.platformUserAgent !== undefined)
        .map((each) => each.id),
    })
    if (key === null) return { outcome: 'audited', told: 0 }
    const keyBackend = this.#deps.backends.find((each) => each.id === key.backendId)
    const keyRoute = keyBackend?.routes.find((each) => each.method === 'POST')
    let answer
    try {
      if (!keyBackend?.platformUserAgent || !keyRoute) return { outcome: 'off', told: 0 }
      answer = await callQuickModel({
        gatewayOrigin: this.#deps.gatewayOrigin,
        route: keyRoute.path,
        userAgent: keyBackend.platformUserAgent,
        key: key.secret,
        body: {
          model: key.model,
          max_tokens: claimsAuditLimits.outputTokens,
          messages,
          tools: [claimsAuditTool],
          tool_choice: 'auto',
        },
        timeoutMs: this.#deps.callMs ?? claimsAuditLimits.callMs,
        ...(this.#deps.fetch ? { fetch: this.#deps.fetch } : {}),
      })
    } catch (error) {
      if (error instanceof QuickCallError)
        return { outcome: error.failure.kind === 'timeout' ? 'timeout' : 'refused', told: 0 }
      throw error
    } finally {
      await keys.revoke(db, key.keyId).catch(() => undefined)
    }
    const parsed = parseClaimsAuditAnswer(answer)
    if (!parsed.ok) return { outcome: 'failed', told: 0 }
    const claims = claimsOf(parsed.findings, [input.answer, ...boundedBlocks(input.blocks)])
    if (claims.length === 0) return { outcome: 'clean', told: 0 }
    // The audit comes up to 30 s after the answer and the client may have written again by then:
    // the row names its turn, and the feed shows it there (plan 102, И4).
    const payload = feedFactsPayloadSchema.parse({
      v: 1,
      layout: null,
      sources: null,
      claims,
      turn,
    })
    await insertFeedEvent(db, { taskId, turnId: task.turnId, row: { type: 'feed.facts', payload } })
    return { outcome: 'told', told: claims.length }
  }

  /** What the audit reads of the turn; null — the turn has no answer to audit. */
  async #input(taskId: string, turn: number, turnId: string): Promise<ClaimsAuditInput | null> {
    const { db } = this.#deps
    const [messages, blocks, calls, facts] = await Promise.all([
      db.$queryRaw<{ message: string | null }[]>`
        SELECT payload->>'message' AS message FROM task_events
        WHERE task_id = ${taskId}::uuid AND type = 'feed.result'
          AND payload->>'turn' = ${String(turn)}
        ORDER BY id DESC LIMIT 1`,
      // The blocks whose checked text this turn of the agent wrote, as С2 reads them.
      db.$queryRaw<{ heading: string | null; text: string | null }[]>`
        SELECT s.heading, COALESCE(s.content, s.markdown) AS text FROM chat_document_sections s
        WHERE s.deleted_rev IS NULL AND s.written_task_id = ${taskId}::uuid
          AND s.written_turn = ${turn} AND s.written_by_user_id IS NULL
        ORDER BY s.document_id, s.position, s.section_key
        LIMIT ${claimsAuditLimits.blocks}`,
      // The tool calls of this turn (С1): the tool, whether it went well, why not, the host.
      db.$queryRaw<CallRow[]>`
        SELECT o.ev->>'tool' AS tool, o.ev->'ok' AS ok, o.ev->>'code' AS code,
          o.ev->>'host' AS host, o.ev->'durationMs' AS ms
        FROM task_events e
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(e.payload->'events') = 'array' THEN e.payload->'events'
          ELSE '[]'::jsonb END) WITH ORDINALITY AS o(ev, n)
        WHERE e.task_id = ${taskId}::uuid AND e.turn_id = ${turnId}::uuid
          AND e.type = 'turn.output' AND o.ev->>'type' = 'tool_call'
        ORDER BY e.id, o.n
        LIMIT ${claimsAuditLimits.toolCalls + 1}`,
      // The line of the facts of the platform of this turn (С2), not an earlier audit's own.
      db.$queryRaw<{ payload: unknown }[]>`
        SELECT payload FROM task_events
        WHERE task_id = ${taskId}::uuid AND turn_id = ${turnId}::uuid AND type = 'feed.facts'
          AND NOT (payload ? 'claims')
        ORDER BY id DESC LIMIT 1`,
    ])
    const answer = messages[0]?.message?.trim() ?? ''
    if (answer === '') return null
    const read = facts[0] ? readFeedFacts.safeParse(facts[0].payload) : null
    const factsText = read?.success ? feedFactsText(read.data) : ''
    return {
      answer,
      blocks: blocks
        .map((row) => [row.heading ?? '', row.text ?? ''].filter((part) => part.trim()).join('\n'))
        .filter((text) => text !== ''),
      calls: calls.flatMap((row): AuditToolCall[] =>
        typeof row.tool === 'string'
          ? [
              {
                tool: row.tool,
                ok: row.ok === true,
                code: typeof row.code === 'string' ? row.code : null,
                host: typeof row.host === 'string' ? row.host : null,
                durationMs: typeof row.ms === 'number' ? row.ms : null,
              },
            ]
          : [],
      ),
      facts: factsText === '' ? null : factsText,
    }
  }
}

/** The audit of a core role: on with CLAIMS_AUDIT, through LLM_CONTROL_URL. */
export function createClaimsAudit(input: {
  db: ClaimsAuditDependencies['db']
  enabled: boolean
  gatewayOrigin: string | undefined
  backends: readonly LlmBackend[]
  logger?: ClaimsAuditDependencies['logger']
  /** core's registry: the audit's metrics (claimsAuditMetrics). */
  registry?: Registry
}): ClaimsAudit {
  return new ClaimsAudit({
    db: input.db,
    enabled: input.enabled,
    gatewayOrigin: input.gatewayOrigin ?? null,
    backends: input.backends,
    ...(input.logger ? { logger: input.logger } : {}),
    ...(input.registry ? { onOutcome: claimsAuditMetrics(input.registry) } : {}),
  })
}
