import { Counter, Histogram, type Registry } from '@prometheus-io/client'
import { quickEditStates, type QuickEditState } from '@repo/domain/artifacts'

/** How a quick edit ended: the final states of `artifact_quick_edits` (a closed list). */
export type QuickEditResult = Exclude<QuickEditState, 'queued' | 'running'>
export const quickEditResults = quickEditStates.filter(
  (state): state is QuickEditResult => state !== 'queued' && state !== 'running',
)

/** What the quick edits tell the metrics (docs/plan/112-tech-dashboards.md, §3.6). */
export interface QuickEditMetrics {
  /** An edit the worker ran ended so, after this many seconds of work. */
  ended(result: QuickEditResult, seconds: number): void
  /** An edit the sweeper found lost and failed: it has no duration of its own. */
  lost(): void
}

/** `raditi_artifact_edits_total{result}` and `raditi_artifact_edit_seconds`; no id in a label. */
export function quickEditMetrics(registry: Registry): QuickEditMetrics {
  const edits = new Counter({
    name: 'raditi_artifact_edits_total',
    help: 'Quick edits of artifact notes by how they ended; failed includes the lost ones the sweep ended',
    labelNames: ['result'],
    registers: [registry],
  })
  const seconds = new Histogram({
    name: 'raditi_artifact_edit_seconds',
    help: 'Duration of a quick edit of artifact notes the worker ran, from its claim to its end',
    buckets: [0.5, 1, 2, 5, 10, 15, 20, 30, 45, 60, 120],
    registers: [registry],
  })
  for (const result of quickEditResults) edits.inc({ result }, 0)
  return {
    ended(result, duration) {
      edits.inc({ result })
      seconds.observe(Math.max(0, duration))
    },
    lost() {
      edits.inc({ result: 'failed' })
    },
  }
}
