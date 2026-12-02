import { Registry } from '@prometheus-io/client'
import { describe, expect, it } from 'vitest'

import { quickEditMetrics, quickEditResults } from './quick-edit-metrics.ts'

describe('quickEditMetrics', () => {
  it('counts the edits by their final state and observes the duration of those the worker ran', async () => {
    const registry = new Registry()
    const metrics = quickEditMetrics(registry)
    metrics.ended('applied', 4.2)
    metrics.ended('refused', 0.4)
    metrics.lost()
    const text = await registry.metrics()
    expect(quickEditResults).toEqual(['applied', 'unchanged', 'refused', 'failed'])
    expect(text).toContain('raditi_artifact_edits_total{result="applied"} 1')
    expect(text).toContain('raditi_artifact_edits_total{result="unchanged"} 0')
    expect(text).toContain('raditi_artifact_edits_total{result="refused"} 1')
    expect(text).toContain('raditi_artifact_edits_total{result="failed"} 1')
    expect(text).toContain('raditi_artifact_edit_seconds_count 2')
    expect(text).toContain('raditi_artifact_edit_seconds_bucket{le="0.5"} 1')
  })
})
