import { z } from 'zod'

import type { Prisma } from './generated/prisma/client.ts'
import { uuidv7 } from './uuidv7.ts'

// The journal of `raditi_read_page` (docs/plan/102-harness-eval.md, И2; plan 101, К1): mcp writes
// one row a read, best effort — the host, the HTTP status, the bytes, the code and the time. Never
// the path, the query or the text of a page: the schema has no place for them. The rows go with
// their workspace (a foreign key) and leave after WEB_PAGE_READ_RETENTION_DAYS (core's sweep).

type RawDb = Pick<Prisma.TransactionClient, '$executeRaw'>

/** How long a read is kept: the retention of raditi-logs (spec §14), as the log line it repeats. */
export const WEB_PAGE_READ_RETENTION_DAYS = 180

const uuid = z.uuid().transform((value) => value.toLowerCase())
const count = z.number().int().min(0).max(2_147_483_647)

const readSchema = z.strictObject({
  workspaceId: uuid,
  taskId: uuid,
  turnNo: count,
  /** A host name or an address literal, as the reader's log line shows it. */
  host: z.string().regex(/^[a-z0-9.:[\]-]{1,253}$/),
  status: z.number().int().min(0).max(599),
  bytes: count,
  /** `ok` or a ReadPageCode. */
  code: z.string().regex(/^(?:ok|[A-Z][A-Z0-9_]{2,39})$/),
  ms: count,
  busy: z.boolean(),
})
export type WebPageReadInput = z.input<typeof readSchema>

/** Writes one read of the journal. */
export async function recordWebPageRead(db: RawDb, input: WebPageReadInput): Promise<void> {
  const row = readSchema.parse(input)
  await db.$executeRaw`
    INSERT INTO web_page_reads
      (id, workspace_id, task_id, turn_no, host, status, bytes, code, ms, busy)
    VALUES (${uuidv7()}::uuid, ${row.workspaceId}::uuid, ${row.taskId}::uuid, ${row.turnNo}::int,
      ${row.host}, ${row.status}::int, ${row.bytes}::int, ${row.code}, ${row.ms}::int,
      ${row.busy}::boolean)`
}

const batchSchema = z.strictObject({
  limit: z.number().int().min(1).max(10_000),
  retentionDays: z.number().int().min(1).max(3_650).optional(),
})

/** Deletes up to `limit` reads older than the retention, oldest first; answers how many. */
export function deleteExpiredWebPageReads(
  db: RawDb,
  input: z.input<typeof batchSchema>,
): Promise<number> {
  const { limit, retentionDays = WEB_PAGE_READ_RETENTION_DAYS } = batchSchema.parse(input)
  return db.$executeRaw`
    DELETE FROM web_page_reads WHERE id IN (
      SELECT id FROM web_page_reads
       WHERE created_at < clock_timestamp() - make_interval(days => ${retentionDays}::int)
       ORDER BY created_at LIMIT ${limit}::int)`
}
