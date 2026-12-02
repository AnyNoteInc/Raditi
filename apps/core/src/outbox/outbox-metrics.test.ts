import { Registry } from '@prometheus-io/client'
import { describe, expect, it, vi } from 'vitest'

import { OutboxBacklogMetrics, outboxDeliveries } from './outbox-metrics.ts'

describe('OutboxBacklogMetrics', () => {
  it('reports the pending rows and the age of the oldest, keeping the last count on a failure', async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([{ pending: 4n, age: 33.25 }])
      .mockRejectedValueOnce(new Error('database away'))
    const metrics = new OutboxBacklogMetrics({ $queryRaw: queryRaw } as never)
    const registry = new Registry()
    metrics.register(registry)
    await metrics.refresh()
    await expect(metrics.refresh()).rejects.toThrow()
    const text = await registry.metrics()
    expect(text).toContain('raditi_outbox_pending 4')
    expect(text).toContain('raditi_outbox_oldest_pending_seconds 33.25')
  })

  it('reads 0 when nothing is pending', async () => {
    const queryRaw = vi.fn().mockResolvedValueOnce([{ pending: 0n, age: null }])
    const metrics = new OutboxBacklogMetrics({ $queryRaw: queryRaw } as never)
    const registry = new Registry()
    metrics.register(registry)
    await metrics.refresh()
    expect(await registry.metrics()).toContain('raditi_outbox_oldest_pending_seconds 0')
  })
})

describe('outboxDeliveries', () => {
  it('labels a delivery by its queue, an unknown topic as other, never by a free text', async () => {
    const registry = new Registry()
    const delivered = outboxDeliveries(registry)
    // A second caller of the same registry counts into the same counter.
    const again = outboxDeliveries(registry)
    delivered('notifications', 'ok')
    again('notifications', 'ok')
    delivered('agent-turns', 'error')
    delivered('auth.welcome:0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a60', 'error')
    const text = await registry.metrics()
    expect(text).toContain('raditi_outbox_deliveries_total{type="notifications",result="ok"} 2')
    expect(text).toContain('raditi_outbox_deliveries_total{type="agent-turns",result="error"} 1')
    expect(text).toContain('raditi_outbox_deliveries_total{type="other",result="error"} 1')
    expect(text).not.toContain('0199b2f4')
  })
})
