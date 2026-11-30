import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  createMigratedSchema,
  schemaClient,
  type MigratedSchema,
} from '../prisma/migrated-schema.ts'
import type { PrismaClient } from './generated/prisma/client.ts'
import { deleteExpiredWebPageReads, recordWebPageRead } from './web-page-reads.ts'

const databaseUrl = process.env.DATABASE_URL

const read = (workspaceId: string, taskId = randomUUID()) => ({
  workspaceId,
  taskId,
  turnNo: 2,
  host: 'site.example',
  status: 200,
  bytes: 1234,
  code: 'ok',
  ms: 87,
  busy: false,
})

describe('recordWebPageRead', () => {
  it('takes a host and a code, never a path or words of a page', async () => {
    const db = { $executeRaw: vi.fn(async () => 1) }
    const workspaceId = randomUUID()
    await recordWebPageRead(db as never, read(workspaceId))
    expect(db.$executeRaw).toHaveBeenCalledTimes(1)
    for (const wrong of [
      { host: 'site.example/secret-path' },
      { host: 'site.example?q=Иванов' },
      { code: 'Факт о рынке' },
      { status: 700 },
      { bytes: -1 },
      { path: '/secret' },
    ])
      await expect(
        recordWebPageRead(db as never, { ...read(workspaceId), ...wrong } as never),
      ).rejects.toThrow()
    expect(db.$executeRaw).toHaveBeenCalledTimes(1)
  })
})

describe.skipIf(!databaseUrl)('PostgreSQL: the journal of page reads', () => {
  let schema: MigratedSchema
  let db: PrismaClient

  beforeAll(async () => {
    schema = await createMigratedSchema(databaseUrl ?? '', 'web_page_reads')
    await schema.migrate()
    db = schemaClient(databaseUrl ?? '', schema)
  }, 60_000)
  afterAll(async () => {
    await db?.$disconnect()
    await schema?.drop()
  })

  it('writes a read, deletes it past the retention, and lets it go with its workspace', async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Synthetic page reads verification', dataClass: 'synthetic' },
    })
    const taskId = randomUUID()
    await recordWebPageRead(db, read(workspace.id, taskId))
    await recordWebPageRead(db, {
      ...read(workspace.id, taskId),
      status: 0,
      bytes: 0,
      code: 'PAGE_TIMEOUT',
      busy: true,
    })
    const rows = await db.$queryRaw<Array<{ code: string; busy: boolean; host: string }>>`
      SELECT code, busy, host FROM web_page_reads WHERE task_id = ${taskId}::uuid ORDER BY id`
    expect(rows).toEqual([
      { code: 'ok', busy: false, host: 'site.example' },
      { code: 'PAGE_TIMEOUT', busy: true, host: 'site.example' },
    ])

    await db.$executeRaw`UPDATE web_page_reads SET created_at = now() - interval '181 days'
      WHERE task_id = ${taskId}::uuid AND code = 'ok'`
    expect(await deleteExpiredWebPageReads(db, { limit: 10 })).toBe(1)
    expect(await deleteExpiredWebPageReads(db, { limit: 10 })).toBe(0)

    await db.workspace.delete({ where: { id: workspace.id } })
    const left = await db.$queryRaw<unknown[]>`
      SELECT 1 FROM web_page_reads WHERE task_id = ${taskId}::uuid`
    expect(left).toEqual([])
  })

  it('takes a search refused by the queue of mcp as a refusal with no latency', async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Synthetic refused search verification', dataClass: 'synthetic' },
    })
    const insert = (latency: number) => db.$executeRaw`INSERT INTO web_search_calls
      (id, workspace_id, task_id, session_id, turn_no, first_epoch, status, latency_ms, finished_at)
      VALUES (${randomUUID()}::uuid, ${workspace.id}::uuid, ${randomUUID()}::uuid, 's', 1, 1,
        'refused_busy', ${latency}::int, now())`
    expect(await insert(0)).toBe(1)
    await expect(insert(5)).rejects.toThrow()
  })
})
