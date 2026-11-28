import { z } from 'zod'

import type { Prisma } from './generated/prisma/client.ts'
import { uuidv7 } from './uuidv7.ts'

// The segments of the raw output of a turn's CLI in raditi-logs (docs/plan/101-harness-reliability.md,
// К2, ОН19; spec §14). core inserts a row before it stores anything under its prefix, so every
// object it may have written has a row the sweep finds; the row is marked written once the manifest
// is stored. After TURN_RAW_LOG_RETENTION_DAYS the sweep deletes the objects, then the row. Only
// keys and sizes are kept here: the text is sealed in S3.

type RawDb = Pick<Prisma.TransactionClient, '$queryRaw'>

/** How long a raw log is kept: the retention of raditi-logs (spec §14). */
export const TURN_RAW_LOG_RETENTION_DAYS = 180

const uuid = z.uuid().transform((value) => value.toLowerCase())
const count = z.number().int().min(0).max(2_147_483_647)

const openSchema = z.strictObject({
  workspaceId: uuid,
  taskId: uuid,
  turnNo: count.min(1),
  epoch: count,
  seq: count,
})

/** `tasks/<taskId>/turns/<turnNo>/<id>/`: under the task, as the events of spec §14. */
export const turnRawLogPrefix = (taskId: string, turnNo: number, id: string): string =>
  `tasks/${taskId}/turns/${turnNo}/${id}/`

export interface OpenedTurnRawLog {
  id: string
  prefix: string
  /** As the database gave it: bound into the seal of every part. */
  createdAt: Date
}

/** Inserts the row of a segment before anything is stored under its prefix. */
export async function openTurnRawLog(
  db: RawDb,
  input: z.input<typeof openSchema>,
): Promise<OpenedTurnRawLog> {
  const row = openSchema.parse(input)
  const id = uuidv7()
  const prefix = turnRawLogPrefix(row.taskId, row.turnNo, id)
  const [created] = await db.$queryRaw<Array<{ created_at: Date }>>`
    INSERT INTO turn_raw_logs (id, workspace_id, task_id, turn_no, epoch, seq, prefix)
    VALUES (${id}::uuid, ${row.workspaceId}::uuid, ${row.taskId}::uuid, ${row.turnNo}::int,
      ${row.epoch}::int, ${row.seq}::int, ${prefix})
    RETURNING created_at`
  return { id, prefix, createdAt: created!.created_at }
}

/** The manifest of the segment is stored: it may be read. false — no such row unwritten. */
export async function markTurnRawLogWritten(
  db: RawDb,
  input: { id: string; sizeBytes: number },
): Promise<boolean> {
  const id = uuid.parse(input.id)
  const sizeBytes = count.parse(input.sizeBytes)
  const rows = await db.$queryRaw<unknown[]>`
    UPDATE turn_raw_logs SET written_at = clock_timestamp(), size_bytes = ${sizeBytes}::int
     WHERE id = ${id}::uuid AND written_at IS NULL
    RETURNING id`
  return rows.length === 1
}

export interface StoredTurnRawLog {
  id: string
  workspaceId: string
  taskId: string
  turnNo: number
  epoch: number
  seq: number
  prefix: string
  createdAt: Date
}

interface StoredRow {
  id: string
  workspace_id: string
  task_id: string
  turn_no: number
  epoch: number
  seq: number
  prefix: string
  created_at: Date
}

const stored = (row: StoredRow): StoredTurnRawLog => ({
  id: row.id,
  workspaceId: row.workspace_id,
  taskId: row.task_id,
  turnNo: row.turn_no,
  epoch: row.epoch,
  seq: row.seq,
  prefix: row.prefix,
  createdAt: row.created_at,
})

/**
 * The written segments of a task — of one turn with `turnNo` — in the order the output came: by
 * turn, epoch and segment.
 */
export async function listTurnRawLogs(
  db: RawDb,
  input: { taskId: string; turnNo?: number },
): Promise<StoredTurnRawLog[]> {
  const taskId = uuid.parse(input.taskId)
  const turnNo = input.turnNo === undefined ? null : count.min(1).parse(input.turnNo)
  const rows = await db.$queryRaw<StoredRow[]>`
    SELECT id, workspace_id, task_id, turn_no, epoch, seq, prefix, created_at
      FROM turn_raw_logs
     WHERE task_id = ${taskId}::uuid AND written_at IS NOT NULL
       AND (${turnNo}::int IS NULL OR turn_no = ${turnNo}::int)
     ORDER BY turn_no, epoch, seq, id`
  return rows.map(stored)
}

/** Segments older than the retention, written or not, oldest first. */
export async function listExpiredTurnRawLogs(
  db: RawDb,
  input: { limit: number; retentionDays?: number },
): Promise<StoredTurnRawLog[]> {
  const limit = z.number().int().min(1).max(1_000).parse(input.limit)
  const days = count.min(1).parse(input.retentionDays ?? TURN_RAW_LOG_RETENTION_DAYS)
  const rows = await db.$queryRaw<StoredRow[]>`
    SELECT id, workspace_id, task_id, turn_no, epoch, seq, prefix, created_at
      FROM turn_raw_logs
     WHERE created_at < clock_timestamp() - make_interval(days => ${days}::int)
     ORDER BY created_at, id
     LIMIT ${limit}::int`
  return rows.map(stored)
}

/**
 * Segments whose workspace or task row is gone, oldest first (docs/plan/101-harness-reliability.md,
 * К2, default of 28.11.2026): the raw logs of a deleted workspace leave with it. The rows keep no
 * foreign keys, so a deletion of the workspace (its tasks go with it) leaves them for the sweep,
 * which deletes the objects and then the row, as it does past the retention.
 */
export async function listOrphanTurnRawLogs(
  db: RawDb,
  input: { limit: number },
): Promise<StoredTurnRawLog[]> {
  const limit = z.number().int().min(1).max(1_000).parse(input.limit)
  const rows = await db.$queryRaw<StoredRow[]>`
    SELECT l.id, l.workspace_id, l.task_id, l.turn_no, l.epoch, l.seq, l.prefix, l.created_at
      FROM turn_raw_logs l
     WHERE NOT EXISTS (SELECT 1 FROM workspaces w WHERE w.id = l.workspace_id)
        OR NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = l.task_id)
     ORDER BY l.created_at, l.id
     LIMIT ${limit}::int`
  return rows.map(stored)
}

/** The objects of the segment are gone: its row goes too. */
export async function deleteTurnRawLog(db: RawDb, input: { id: string }): Promise<boolean> {
  const id = uuid.parse(input.id)
  const rows = await db.$queryRaw<unknown[]>`
    DELETE FROM turn_raw_logs WHERE id = ${id}::uuid RETURNING id`
  return rows.length === 1
}
