import { Registry } from '@prometheus-io/client'
import { describe, expect, it } from 'vitest'

import { passMetrics } from './pass-metrics.ts'

describe('passMetrics', () => {
  it('observes the duration of turns by outcome and the wait of passes, with no id', async () => {
    const registry = new Registry()
    const metrics = passMetrics(registry)
    // The worker and the runner take the same histograms of one registry.
    passMetrics(registry).turnEnded('completed', 42)
    metrics.turnEnded('failed', 3)
    metrics.queueWaited(0.3)
    metrics.queueWaited(-1)
    const text = await registry.metrics()
    expect(text).toContain('raditi_turn_duration_seconds_count{outcome="completed"} 1')
    expect(text).toContain('raditi_turn_duration_seconds_count{outcome="failed"} 1')
    expect(text).toContain('raditi_turn_duration_seconds_count{outcome="cancelled"} 0')
    expect(text).toContain('raditi_turn_duration_seconds_bucket{le="7200",outcome="completed"} 1')
    expect(text).toContain('raditi_turn_queue_wait_seconds_count 2')
    expect(text).toContain('raditi_turn_queue_wait_seconds_bucket{le="0.1"} 1')
    expect(text).not.toMatch(/task|user_id|workspace/)
  })
})
