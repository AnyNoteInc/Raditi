import { billingDay, DomainError, freeChatModel, freeModelRequestsPerDay } from '@repo/domain'
import { z } from 'zod'

import type { BillingTx } from './accounts.ts'

// The free model (docs/plan/111-free-model.md): a chat on it takes no reserve and is never
// charged, so what bounds it is the count of its requests to the agent within a Moscow day (БМ5).
// A request is counted when it is written (`feed.request`), before core starts its turn: requests
// that wait in the queue count as well, so a burst of new chats cannot pass the limit at zero.

const querySchema = z.strictObject({ workspaceId: z.uuid(), now: z.date() })
export type FreeModelDayQuery = z.infer<typeof querySchema>

/** The free requests of a workspace on the Moscow day of `now`: their limit and how many came. */
export interface FreeModelDay {
  limit: number
  used: number
}

/**
 * The requests to the agent — the first words, answers, «Продолжить», commands, queued words —
 * the free chats of a workspace wrote on the Moscow day of `now`: rows `feed.request` of chats
 * that are not billable and run on the free model. Read only, no lock.
 */
export async function freeModelRequestsToday(
  tx: Pick<BillingTx, '$queryRaw'>,
  input: FreeModelDayQuery,
): Promise<FreeModelDay> {
  const { workspaceId, now } = querySchema.parse(input)
  const { start, end } = billingDay(now)
  const rows = await tx.$queryRaw<{ used: number }[]>`
    SELECT count(*)::int AS used
    FROM task_events e JOIN tasks t ON t.id = e.task_id
    WHERE t.workspace_id = ${workspaceId}::uuid AND NOT t.billable
      AND t.chat_model = ${freeChatModel} AND e.type = 'feed.request'
      AND e.created_at >= ${start} AND e.created_at < ${end}`
  return { limit: freeModelRequestsPerDay, used: rows[0]?.used ?? 0 }
}

/** The free requests of the day are spent (БМ5): the next one waits for tomorrow. */
export const freeModelDailyLimit = (day: FreeModelDay) =>
  new DomainError(
    'FREE_MODEL_DAILY_LIMIT',
    `The free model took ${day.used} of ${day.limit} requests today`,
    429,
    { limit: day.limit },
  )

/**
 * Refuses the next request to a free chat when the free requests of the day are spent. Joins the
 * caller's transaction and takes the transaction lock of the free model of the workspace first,
 * so that concurrent requests are counted one after another: the caller writes its `feed.request`
 * before the transaction commits and the lock is let go.
 */
export async function requireFreeModelRequest(
  tx: Pick<BillingTx, '$queryRaw' | '$executeRaw'>,
  input: FreeModelDayQuery,
): Promise<void> {
  const { workspaceId } = querySchema.parse(input)
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`free-model:${workspaceId}`}, 0))`
  const day = await freeModelRequestsToday(tx, input)
  if (day.used >= day.limit) throw freeModelDailyLimit(day)
}
