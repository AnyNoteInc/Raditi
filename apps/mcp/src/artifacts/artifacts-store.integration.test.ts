import { randomUUID } from 'node:crypto'

import { createPrismaClient, type PrismaClient } from '@repo/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { postgresArtifactsStore } from './artifacts-store.ts'

const databaseUrl = process.env.DATABASE_URL
const enabled = Boolean(databaseUrl && process.env.RADITI_GATEWAY_DB_TESTS === '1')

/**
 * The frames `artifact_layout` drew in a turn (plan 101, С7, С2) on PostgreSQL: one row a frame,
 * the latest render, its outcome by the CHECK; what `take` counted, read without counting.
 */
describe.skipIf(!enabled)('the layout checks of a turn with PostgreSQL', () => {
  let db: PrismaClient
  let clock = 1_800_000_000_000
  const now = () => clock

  beforeAll(() => {
    db = createPrismaClient({ databaseUrl: databaseUrl ?? '', log: [] })
  })
  afterAll(async () => {
    await db.$disconnect()
  })

  it('keeps the latest render of each frame of a turn, ok or problems', async () => {
    const store = postgresArtifactsStore(db, now)
    const taskId = randomUUID()
    const artifactId = randomUUID()
    const key = (char: string) => char.repeat(26)
    await store.recordLayoutCheck({
      taskId,
      turnNo: 2,
      artifactId,
      frame: 's1',
      thumbKey: key('a'),
      problems: 3,
    })
    await store.recordLayoutCheck({
      taskId,
      turnNo: 2,
      artifactId,
      frame: 's1',
      thumbKey: key('b'),
      problems: 0,
    })
    await store.recordLayoutCheck({
      taskId,
      turnNo: 2,
      artifactId,
      frame: 's2',
      thumbKey: key('c'),
      problems: 1,
    })
    // Another turn of the same chat is its own.
    await store.recordLayoutCheck({
      taskId,
      turnNo: 3,
      artifactId,
      frame: 's1',
      thumbKey: key('d'),
      problems: 0,
    })
    const checks = await store.layoutChecks(taskId, 2, artifactId)
    expect(checks.sort((a, b) => a.frame.localeCompare(b.frame))).toEqual([
      { frame: 's1', thumbKey: key('b'), problems: 0 },
      { frame: 's2', thumbKey: key('c'), problems: 1 },
    ])
    const rows = await db.artifactLayoutCheck.findMany({
      where: { taskId, turnNo: 2 },
      orderBy: { frame: 'asc' },
      select: { outcome: true },
    })
    expect(rows.map((row) => row.outcome)).toEqual(['ok', 'problems'])
    // The CHECK holds the outcome to the count.
    await expect(
      db.artifactLayoutCheck.create({
        data: {
          taskId,
          turnNo: 4,
          artifactId,
          frame: 's1',
          thumbKey: key('e'),
          outcome: 'ok',
          problems: 2,
        },
      }),
    ).rejects.toThrow()
  })

  it('reads what take counted without counting, and nothing once the window ended', async () => {
    const store = postgresArtifactsStore(db, now)
    const key = `artifact-layout:${randomUUID()}:1`
    expect(await store.counted(key)).toBe(0)
    expect(await store.take(key, 20)).toBe(1)
    expect(await store.take(key, 20)).toBe(2)
    expect(await store.counted(key)).toBe(2)
    expect(await store.counted(key)).toBe(2)
    clock += 2 * 24 * 60 * 60 * 1000
    expect(await store.counted(key)).toBe(0)
  })
})
