import { runnerPollStatsSchema, sandboxEgressResults } from '@repo/domain'
import { GatewayEgressTally } from '@repo/sandbox-providers'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { EGRESS_READ_MS, RunnerStats } from './runner-stats.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('RunnerStats', () => {
  it('carries the warm pool and the egress totals of the gateways, as the poll takes them', () => {
    const egress = new GatewayEgressTally()
    egress.started('a')
    egress.observe('a', JSON.stringify({ ok: 4, forbidden_sni: 1 }))
    const stats = new RunnerStats({ egress, warm: { pool: () => ({ idle: 2, limit: 4 }) } })
    const snapshot = stats.snapshot()
    expect(runnerPollStatsSchema.parse(snapshot)).toEqual(snapshot)
    expect(snapshot.warm).toEqual({ idle: 2, limit: 4 })
    expect(snapshot.egress).toMatchObject({ ok: 4, forbidden_sni: 1, other: 0 })
    expect(Object.keys(snapshot.egress).sort()).toEqual([...sandboxEgressResults].sort())
  })

  it('reports an empty pool of no size without warm containers', () => {
    const stats = new RunnerStats({ egress: new GatewayEgressTally(), warm: null })
    expect(stats.snapshot().warm).toEqual({ idle: 0, limit: 0 })
  })

  it('reads the gateways every minute, one read at a time, until it stops', async () => {
    vi.useFakeTimers()
    let finish: (() => void) | undefined
    const refresh = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    const stats = new RunnerStats({ egress: { refresh, totals: vi.fn() }, warm: null })
    stats.start()
    await vi.advanceTimersByTimeAsync(EGRESS_READ_MS)
    expect(refresh).toHaveBeenCalledOnce()
    // The first read hangs: the next minute does not start another.
    await vi.advanceTimersByTimeAsync(EGRESS_READ_MS)
    expect(refresh).toHaveBeenCalledOnce()
    finish!()
    await vi.advanceTimersByTimeAsync(EGRESS_READ_MS)
    expect(refresh).toHaveBeenCalledTimes(2)
    finish!()
    stats.stop()
    await vi.advanceTimersByTimeAsync(3 * EGRESS_READ_MS)
    expect(refresh).toHaveBeenCalledTimes(2)
  })
})
