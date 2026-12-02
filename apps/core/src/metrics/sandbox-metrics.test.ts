import { Registry } from '@prometheus-io/client'
import { describe, expect, it } from 'vitest'

import { execErrorReasons, sandboxMetrics } from './sandbox-metrics.ts'

describe('sandboxMetrics', () => {
  it('is made once per registry, so the runner API and the sessions count into one', () => {
    const registry = new Registry()
    expect(sandboxMetrics(registry)).toBe(sandboxMetrics(registry))
    expect(sandboxMetrics(new Registry())).not.toBe(sandboxMetrics(registry))
  })

  it('shows every closed label set of its counters at zero before the first failure', async () => {
    const registry = new Registry()
    sandboxMetrics(registry)
    const errors = await registry.getSingleMetric('raditi_sandbox_exec_errors_total')!.get()
    expect(errors.values.map((value) => value.labels.reason).sort()).toEqual(
      [...execErrorReasons].sort(),
    )
    expect(errors.values.every((value) => value.value === 0)).toBe(true)
    const warm = await registry.getSingleMetric('raditi_sandbox_warm_total')!.get()
    expect(warm.values.map((value) => value.labels.result).sort()).toEqual(['hit', 'miss'])
  })

  it('reads the runners at a scrape, with no label at all', async () => {
    const registry = new Registry()
    const metrics = sandboxMetrics(registry)
    metrics.watchRunners(() => ({ connected: 2, lastSeenAt: 1_700_000_000_500 }))
    const text = await registry.metrics()
    expect(text).toContain('raditi_runners_connected 2')
    expect(text).toContain('raditi_runner_last_seen_timestamp_seconds 1700000000.5')
  })

  it('observes starts, phases and snapshots under their closed labels', async () => {
    const registry = new Registry()
    const metrics = sandboxMetrics(registry)
    metrics.sandboxStart('ok', 3)
    metrics.preparePhase('workspace', 12)
    metrics.snapshot('save', 'ok', 4, 5 * 1024 * 1024)
    metrics.snapshot('restore', 'error', 1)
    metrics.snapshotError('restore', 's3')
    metrics.execError('timeout')
    const text = await registry.metrics()
    expect(text).toContain('raditi_sandbox_start_seconds_count{result="ok"} 1')
    expect(text).toContain('raditi_turn_prepare_seconds_count{phase="workspace"} 1')
    expect(text).toContain('raditi_snapshot_bytes_count{op="save"} 1')
    expect(text).not.toContain('raditi_snapshot_bytes_count{op="restore"}')
    expect(text).toContain('raditi_snapshot_errors_total{op="restore",reason="s3"} 1')
    expect(text).toContain('raditi_sandbox_exec_errors_total{reason="timeout"} 1')
  })
})
