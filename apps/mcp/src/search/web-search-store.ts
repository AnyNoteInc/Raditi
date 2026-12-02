import type { Prisma, PrismaClient } from '@repo/db'
import {
  freeChatModel,
  freeChatSearchesPerTurn,
  terminalTaskStatuses,
  WEB_SEARCH_RESULT_HASHES_MAX,
} from '@repo/domain'
import { z } from 'zod'

import type { McpTurnAccess } from '../access/mcp-access.ts'
import type { McpWebSearchConfig } from '../config/config.ts'
import type { WebSearchStatus } from './yandex-search.ts'

/**
 * Why a call is refused before it leaves: the limit it would pass, no reserve of credits under the
 * task (spec §20: a workspace is bounded by its credits alone; a free chat needs none, plan 111,
 * БМ9), or no live turn.
 */
export type WebSearchRefusal = 'turn_limit' | 'service_limit' | 'no_credits' | 'unavailable'

/**
 * The status of the row a refusal leaves (plan 101, С5): a refusal by a limit or by credits is
 * written, so the searches a turn wanted are seen, not only the ones it got. Such a row never left
 * for the service and counts toward no limit. A turn that is not live or a database that is out
 * leaves none: there is no turn to write it for, or nowhere to write it.
 */
export const webSearchRefusalStatuses = {
  turn_limit: 'refused_turn',
  service_limit: 'refused_service',
  no_credits: 'refused_credits',
} as const satisfies Partial<Record<WebSearchRefusal, string>>
type RecordedRefusal = keyof typeof webSearchRefusalStatuses
/**
 * A reserved call the queue of this process refused before it left (RequestPacer: no turn within
 * the wait; docs/plan/102-harness-eval.md, И6; plan 101, ВЯ3): a refusal, counted toward no limit.
 * A `rate_limited` answer of the service itself left and stays a call.
 */
export const WEB_SEARCH_BUSY_STATUS = 'refused_busy'
const refusedStatuses: string[] = [
  ...Object.values(webSearchRefusalStatuses),
  WEB_SEARCH_BUSY_STATUS,
]

/**
 * What the calls before this one used, as the reservation counted them (this one and refusals not
 * included).
 * The workspace's month is counted, not limited: its average tells the price of a search later.
 */
export interface WebSearchUsage {
  turn: number
  workspaceMonth: number
  serviceMonth: number
}

export type WebSearchReservation =
  | { reserved: true; id: string; usage: WebSearchUsage }
  | { reserved: false; refusal: WebSearchRefusal; usage?: WebSearchUsage }

export interface WebSearchStore {
  /**
   * Counts the call before it leaves, or refuses it and writes the refusal (best effort); never
   * throws.
   */
  reserve(scope: McpTurnAccess, limits: McpWebSearchConfig['limits']): Promise<WebSearchReservation>
  /**
   * How the reserved call ended, with the sha256 of each result address (`webSearchResultHashes`;
   * plan 102, finding B); a failure to write it is the caller's to log, not the agent's.
   */
  finish(
    id: string,
    status: WebSearchStatus,
    latencyMs: number,
    resultUrlHashes?: readonly string[],
  ): Promise<void>
  /**
   * The reserved call never left (the queue of this process refused it): its row becomes a refusal
   * (`refused_busy`) and gives its place back to every limit. A failure is the caller's to log.
   */
  refuseBusy(id: string): Promise<void>
}

/**
 * One key for every reservation: calls are counted one at a time, so parallel calls of a turn, of
 * a workspace and of the service never pass a limit together. A search is a few a minute at most.
 */
const RESERVATION_LOCK = 'mcp:web-search'

const usageRowSchema = z.object({
  turn: z.number().int().min(0),
  workspaceMonth: z.number().int().min(0),
  serviceMonth: z.number().int().min(0),
})

type Db = Pick<PrismaClient, '$transaction' | 'webSearchCall'>

/**
 * The counts of `raditi_search_web` in PostgreSQL (`web_search_calls`): the turn is admitted once
 * more for the call and its task must hold an active reserve of credits — no credits, no searches;
 * the month is the calendar month in Moscow, and a reserved call counts whatever becomes of it —
 * the service may bill a request that timed out here. A refusal by a limit or by credits is a row
 * too (`refused_*`, written after the reservation, outside its lock), which no count includes.
 */
export class PostgresWebSearchStore implements WebSearchStore {
  constructor(private readonly db: Db) {}

  async reserve(
    scope: McpTurnAccess,
    limits: McpWebSearchConfig['limits'],
  ): Promise<WebSearchReservation> {
    let reservation: WebSearchReservation
    try {
      reservation = await this.db.$transaction(async (tx): Promise<WebSearchReservation> => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${RESERVATION_LOCK}, 0))::text`
        if (!(await turnIsLive(tx, scope))) return { reserved: false, refusal: 'unavailable' }
        const payment = await searchPayment(tx, scope)
        if (!payment) return { reserved: false, refusal: 'no_credits' }
        const turnLimit =
          payment === 'free' ? Math.min(limits.turn, freeChatSearchesPerTurn) : limits.turn
        const [row] = await tx.$queryRaw<unknown[]>`
          WITH month AS (
            SELECT date_trunc('month', clock_timestamp() AT TIME ZONE 'Europe/Moscow')
              AT TIME ZONE 'Europe/Moscow' AS start)
          SELECT
            (SELECT count(*)::int FROM web_search_calls
              WHERE task_id = ${scope.taskId}::uuid AND session_id = ${scope.sessionId}
                AND turn_no = ${scope.turn} AND first_epoch = ${scope.firstEpoch}
                AND (status IS NULL OR status <> ALL(${refusedStatuses}::text[]))) AS turn,
            (SELECT count(*)::int FROM web_search_calls, month
              WHERE workspace_id = ${scope.workspaceId}::uuid
                AND created_at >= month.start
                AND (status IS NULL OR status <> ALL(${refusedStatuses}::text[]))) AS "workspaceMonth",
            (SELECT count(*)::int FROM web_search_calls, month
              WHERE created_at >= month.start
                AND (status IS NULL OR status <> ALL(${refusedStatuses}::text[]))) AS "serviceMonth"`
        const usage = usageRowSchema.parse(row)
        const refusal: WebSearchRefusal | null =
          usage.turn >= turnLimit
            ? 'turn_limit'
            : usage.serviceMonth >= limits.serviceMonth
              ? 'service_limit'
              : null
        if (refusal) return { reserved: false, refusal, usage }
        const call = await tx.webSearchCall.create({
          data: {
            workspaceId: scope.workspaceId,
            taskId: scope.taskId,
            sessionId: scope.sessionId,
            turnNo: scope.turn,
            firstEpoch: scope.firstEpoch,
          },
          select: { id: true },
        })
        return { reserved: true, id: call.id, usage }
      })
    } catch {
      // An outage of the database: the call does not leave uncounted.
      return { reserved: false, refusal: 'unavailable' }
    }
    if (!reservation.reserved && isRecorded(reservation.refusal)) {
      await this.#recordRefusal(scope, reservation.refusal)
    }
    return reservation
  }

  /**
   * The row of a refused call: who and when, with its status, never the query. A failure to write
   * it changes nothing for the agent — the refusal stands, and the caller logs it anyway.
   */
  async #recordRefusal(scope: McpTurnAccess, refusal: RecordedRefusal): Promise<void> {
    try {
      const now = new Date()
      await this.db.webSearchCall.create({
        data: {
          workspaceId: scope.workspaceId,
          taskId: scope.taskId,
          sessionId: scope.sessionId,
          turnNo: scope.turn,
          firstEpoch: scope.firstEpoch,
          status: webSearchRefusalStatuses[refusal],
          latencyMs: 0,
          createdAt: now,
          finishedAt: now,
        },
        select: { id: true },
      })
    } catch {
      // Best effort: the journal line of the refusal still counts it.
    }
  }

  async refuseBusy(id: string): Promise<void> {
    await this.db.webSearchCall.updateMany({
      where: { id, status: null },
      data: { status: WEB_SEARCH_BUSY_STATUS, latencyMs: 0, finishedAt: new Date() },
    })
  }

  async finish(
    id: string,
    status: WebSearchStatus,
    latencyMs: number,
    resultUrlHashes: readonly string[] = [],
  ): Promise<void> {
    await this.db.webSearchCall.updateMany({
      where: { id, status: null },
      data: {
        status,
        latencyMs: Math.max(0, Math.round(latencyMs)),
        finishedAt: new Date(),
        resultUrlHashes: [...new Set(resultUrlHashes)].slice(0, WEB_SEARCH_RESULT_HASHES_MAX),
      },
    })
  }
}

const isRecorded = (refusal: WebSearchRefusal): refusal is RecordedRefusal =>
  Object.hasOwn(webSearchRefusalStatuses, refusal)

/**
 * The admission of the guard (`PostgresMcpAccess`) once more, inside the reservation: the key, its
 * assignment and the turn lease are live now, not only when the request came in.
 */
async function turnIsLive(tx: Prisma.TransactionClient, scope: McpTurnAccess): Promise<boolean> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM llm_keys k JOIN tasks t ON t.id = k.task_id
    JOIN turn_assignments a ON a.task_id = t.id AND a.site_id = ${scope.taskId}::uuid
      AND a.session_id = k.session_id AND a.turn_no = k.turn_no AND a.first_epoch = k.first_epoch
    JOIN site_leases l ON l.site_id = a.site_id AND l.holder_task_id = t.id
      AND l.epoch = a.lease_epoch
    WHERE k.id = ${scope.keyId}::uuid AND t.id = ${scope.taskId}::uuid
      AND t.workspace_id = ${scope.workspaceId}::uuid
      AND a.session_id = ${scope.sessionId} AND a.turn_no = ${scope.turn}
      AND a.first_epoch = ${scope.firstEpoch} AND a.lease_epoch = ${scope.epoch}
      AND k.mcp_token_hash IS NOT NULL AND k.revoke_requested_at IS NULL AND k.revoked_at IS NULL
      AND k.task_attempt = t.attempt AND k.expires_at > clock_timestamp()
      AND k.valid_until > clock_timestamp()
      AND a.deadline_at > clock_timestamp() AND a.finished_at IS NULL AND a.outcome IS NULL
      AND l.operation = 'turn' AND NOT l.held_for_operator AND l.expires_at > clock_timestamp()
      AND t.content_retired_at IS NULL
      AND t.status <> ALL(${[...terminalTaskStatuses]}::"TaskStatus"[])`
  return rows.length === 1
}

/**
 * How the task of the call may search: `credits` — it holds an active reserve of credits
 * (`credit_holds`) for its current attempt, the one its turn key is for: every paid pass of a chat
 * runs on one, and a workspace whose credits are spent starts none; `free` — a chat on the free
 * model (plan 111, БМ1), which runs on none and searches all the same (БМ9) under its own turn
 * limit (`freeChatSearchesPerTurn`); its model never changes (БМ4). null — neither: other unbilled
 * tasks (an undo, an operator's retry) do not search without a reserve.
 */
async function searchPayment(
  tx: Prisma.TransactionClient,
  scope: McpTurnAccess,
): Promise<'credits' | 'free' | null> {
  const rows = await tx.$queryRaw<{ held: boolean; free: boolean }[]>`
    SELECT
      EXISTS (SELECT 1 FROM credit_holds h
        WHERE h.task_id = t.id AND h.attempt = t.attempt AND h.status = 'active'
          AND h.expires_at > clock_timestamp()) AS held,
      (NOT t.billable AND t.chat_model IS NOT DISTINCT FROM ${freeChatModel}) AS free
    FROM tasks t WHERE t.id = ${scope.taskId}::uuid`
  const [row] = rows
  if (row?.held) return 'credits'
  return row?.free ? 'free' : null
}
