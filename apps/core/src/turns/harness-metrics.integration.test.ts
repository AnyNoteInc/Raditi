import { createPrismaClient, type PrismaClient } from '@repo/db'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { readBothWindows, windowMetrics, type MetricsWindow } from './harness-metrics.ts'

// The SQL of the metrics against the migrated schema (`pnpm verify:db`): every query parses and
// reads the columns it names, in a transaction that cannot write. The numbers are checked by the
// unit test on fixture rows; here the windows may hold whatever the shared database has.
const databaseUrl = process.env.DATABASE_URL
const enabled = Boolean(databaseUrl && process.env.RADITI_GATEWAY_DB_TESTS === '1')

describe.skipIf(!enabled)('harness metrics on PostgreSQL', () => {
  let prisma: PrismaClient
  beforeAll(() => {
    prisma = createPrismaClient({ databaseUrl: databaseUrl!, log: [] })
  })
  afterAll(async () => {
    await prisma?.$disconnect()
  })

  const window = (from: string, to: string, cap: number): MetricsWindow => ({
    from: new Date(from),
    to: new Date(to),
    days: (Date.parse(to) - Date.parse(from)) / 86_400_000,
    cap,
  })

  it('reads both windows read-only', async () => {
    const windows = {
      before: window('2020-01-01T00:00:00.000Z', '2020-01-15T00:00:00.000Z', 3),
      after: window('2020-01-15T00:00:00.000Z', new Date().toISOString(), 10),
    }
    const rows = await readBothWindows(prisma, windows, 30)
    const before = windowMetrics(windows.before, rows.before)
    expect(before.m1.turns).toBe(0)
    expect(before.m6.completedTurns).toBe(0)
    expect(windowMetrics(windows.after, rows.after).window.searchCap).toBe(10)
  })
})
