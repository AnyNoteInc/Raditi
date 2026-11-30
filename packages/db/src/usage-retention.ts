import { z } from 'zod'

import type { Prisma } from './generated/prisma/client.ts'

// Retention of the facts of turns that have no other owner (docs/plan/101-harness-reliability.md,
// К2, ОН19; defaults of plan 101 §1):
//
// - `artifact_layout_checks` — what `artifact_layout` drew in a turn. `feed.facts` reads only the
//   turn that just ended, the operator's post-mortem the last weeks: 180 days, as raditi-logs.
// - `web_search_calls` — the count of the agent's searches. The service's month (Moscow calendar
//   month) needs only the current month; the price of a search is to be set from the average per
//   client over what has been accumulated (spec §20, ВП4): 400 days keep a whole year with every
//   month whole.
//
// Each call deletes at most `limit` of the oldest rows past the cutoff and answers how many it
// deleted; the caller repeats while a call deletes a full batch.

type RawDb = Pick<Prisma.TransactionClient, '$executeRaw'>

export const ARTIFACT_LAYOUT_CHECK_RETENTION_DAYS = 180
export const WEB_SEARCH_CALL_RETENTION_DAYS = 400

const batchSchema = z.strictObject({
  limit: z.number().int().min(1).max(10_000),
  retentionDays: z.number().int().min(1).max(3_650).optional(),
})

/** Deletes up to `limit` layout checks older than the retention, oldest first. */
export function deleteExpiredLayoutChecks(
  db: RawDb,
  input: z.input<typeof batchSchema>,
): Promise<number> {
  const { limit, retentionDays = ARTIFACT_LAYOUT_CHECK_RETENTION_DAYS } = batchSchema.parse(input)
  return db.$executeRaw`
    DELETE FROM artifact_layout_checks WHERE (task_id, turn_no, artifact_id, frame) IN (
      SELECT task_id, turn_no, artifact_id, frame FROM artifact_layout_checks
       WHERE checked_at < clock_timestamp() - make_interval(days => ${retentionDays}::int)
       ORDER BY checked_at LIMIT ${limit}::int)`
}

/** Deletes up to `limit` searches older than the retention, oldest first. */
export function deleteExpiredWebSearchCalls(
  db: RawDb,
  input: z.input<typeof batchSchema>,
): Promise<number> {
  const { limit, retentionDays = WEB_SEARCH_CALL_RETENTION_DAYS } = batchSchema.parse(input)
  return db.$executeRaw`
    DELETE FROM web_search_calls WHERE id IN (
      SELECT id FROM web_search_calls
       WHERE created_at < clock_timestamp() - make_interval(days => ${retentionDays}::int)
       ORDER BY created_at LIMIT ${limit}::int)`
}
