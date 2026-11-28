import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  createMigratedSchema,
  schemaClient,
  type MigratedSchema,
} from '../prisma/migrated-schema.ts'
import type { PrismaClient } from './generated/prisma/client.ts'
import {
  deleteTurnRawLog,
  listExpiredTurnRawLogs,
  listOrphanTurnRawLogs,
  listTurnRawLogs,
  markTurnRawLogWritten,
  openTurnRawLog,
  turnRawLogPrefix,
} from './turn-raw-logs.ts'
import { deleteExpiredLayoutChecks, deleteExpiredWebSearchCalls } from './usage-retention.ts'

const databaseUrl = process.env.DATABASE_URL

describe('turnRawLogPrefix', () => {
  it('puts a segment under its task and turn in raditi-logs', () => {
    expect(turnRawLogPrefix('t', 3, 'id')).toBe('tasks/t/turns/3/id/')
  })
})

describe.skipIf(!databaseUrl)('PostgreSQL: raw logs of turns and the retention of facts', () => {
  let schema: MigratedSchema
  let db: PrismaClient

  beforeAll(async () => {
    schema = await createMigratedSchema(databaseUrl ?? '', 'turn_raw_logs')
    await schema.migrate()
    db = schemaClient(databaseUrl ?? '', schema)
  }, 60_000)
  afterAll(async () => {
    await db?.$disconnect()
    await schema?.drop()
  })

  it('lists only written segments of a task in the order of the output', async () => {
    const workspaceId = randomUUID()
    const taskId = randomUUID()
    const second = await openTurnRawLog(db, { workspaceId, taskId, turnNo: 1, epoch: 2, seq: 0 })
    const first = await openTurnRawLog(db, { workspaceId, taskId, turnNo: 1, epoch: 1, seq: 0 })
    const unwritten = await openTurnRawLog(db, {
      workspaceId,
      taskId,
      turnNo: 2,
      epoch: 1,
      seq: 0,
    })
    expect(first.prefix).toBe(`tasks/${taskId}/turns/1/${first.id}/`)
    expect(await markTurnRawLogWritten(db, { id: second.id, sizeBytes: 10 })).toBe(true)
    expect(await markTurnRawLogWritten(db, { id: first.id, sizeBytes: 20 })).toBe(true)
    expect(await markTurnRawLogWritten(db, { id: first.id, sizeBytes: 20 })).toBe(false)
    const listed = await listTurnRawLogs(db, { taskId })
    expect(listed.map((row) => row.id)).toEqual([first.id, second.id])
    expect(await listTurnRawLogs(db, { taskId, turnNo: 2 })).toEqual([])
    expect(unwritten.id).not.toBe(first.id)
  })

  it('finds segments past the retention, written or not, and deletes their rows', async () => {
    const workspaceId = randomUUID()
    const taskId = randomUUID()
    const old = await openTurnRawLog(db, { workspaceId, taskId, turnNo: 1, epoch: 1, seq: 0 })
    const fresh = await openTurnRawLog(db, { workspaceId, taskId, turnNo: 1, epoch: 1, seq: 1 })
    await db.$executeRaw`UPDATE turn_raw_logs SET created_at = now() - interval '181 days'
      WHERE id = ${old.id}::uuid`
    const expired = await listExpiredTurnRawLogs(db, { limit: 100 })
    expect(expired.map((row) => row.id)).toContain(old.id)
    expect(expired.map((row) => row.id)).not.toContain(fresh.id)
    expect(await deleteTurnRawLog(db, { id: old.id })).toBe(true)
    expect(await deleteTurnRawLog(db, { id: old.id })).toBe(false)
  })

  it('finds the segments of a deleted workspace, and only those', async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Synthetic raw log verification', dataClass: 'synthetic' },
    })
    const task = await db.task.create({
      data: { workspaceId: workspace.id, status: 'running', modelClass: 'standard' },
    })
    const ref = { workspaceId: workspace.id, taskId: task.id, turnNo: 1, epoch: 1 }
    const live = await openTurnRawLog(db, { ...ref, seq: 0 })
    const ofMissingTask = await openTurnRawLog(db, { ...ref, taskId: randomUUID(), seq: 0 })
    const ids = async () => (await listOrphanTurnRawLogs(db, { limit: 1_000 })).map((r) => r.id)
    expect(await ids()).not.toContain(live.id)
    expect(await ids()).toContain(ofMissingTask.id)

    await db.task.delete({ where: { id: task.id } })
    await db.workspace.delete({ where: { id: workspace.id } })
    expect(await ids()).toContain(live.id)
    expect(await deleteTurnRawLog(db, { id: live.id })).toBe(true)
    expect(await deleteTurnRawLog(db, { id: ofMissingTask.id })).toBe(true)
  })

  it('deletes layout checks and searches past their retention in batches', async () => {
    const taskId = randomUUID()
    const artifactId = randomUUID()
    for (const [frame, age] of [
      ['a', '200 days'],
      ['b', '190 days'],
      ['c', '1 day'],
    ] as const)
      await db.$executeRaw`INSERT INTO artifact_layout_checks
        (task_id, turn_no, artifact_id, frame, thumb_key, outcome, problems, checked_at)
        VALUES (${taskId}::uuid, 1, ${artifactId}::uuid, ${frame}, ${'x'.repeat(26)}, 'ok', 0,
          now() - ${age}::interval)`
    expect(await deleteExpiredLayoutChecks(db, { limit: 1 })).toBe(1)
    expect(await deleteExpiredLayoutChecks(db, { limit: 10 })).toBe(1)
    expect(await deleteExpiredLayoutChecks(db, { limit: 10 })).toBe(0)
    const left = await db.$queryRaw<Array<{ frame: string }>>`
      SELECT frame FROM artifact_layout_checks WHERE task_id = ${taskId}::uuid`
    expect(left).toEqual([{ frame: 'c' }])

    const workspace = await db.workspace.create({
      data: { name: 'Synthetic retention verification', dataClass: 'synthetic' },
    })
    for (const age of ['401 days', '10 days'])
      await db.$executeRaw`INSERT INTO web_search_calls
        (id, workspace_id, task_id, session_id, turn_no, first_epoch, status, latency_ms,
         created_at, finished_at)
        VALUES (${randomUUID()}::uuid, ${workspace.id}::uuid, ${taskId}::uuid, 's', 1, 1, 'ok', 5,
          now() - ${age}::interval, now() - ${age}::interval)`
    expect(await deleteExpiredWebSearchCalls(db, { limit: 10 })).toBe(1)
    expect(await deleteExpiredWebSearchCalls(db, { limit: 10 })).toBe(0)
  })
})
