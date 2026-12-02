import type { Registry } from '@prometheus-io/client'

import { histogramOnce } from '../metrics/metric-once.ts'

/** How a turn that ran ended: the kinds of PassEnding a turn of the agent comes to. */
export const turnDurationOutcomes = ['completed', 'failed', 'cancelled'] as const
export type TurnDurationOutcome = (typeof turnDurationOutcomes)[number]

/** What the passes of the agent tell the metrics (docs/plan/112-tech-dashboards.md, §3.6). */
export interface PassMetrics {
  /** A turn ran under the supervisor (its preparation included) and ended so. */
  turnEnded(outcome: TurnDurationOutcome, seconds: number): void
  /** A job of a pass waited this long in `agent-turns` before a worker took it. */
  queueWaited(seconds: number): void
}

export const noPassMetrics: PassMetrics = { turnEnded() {}, queueWaited() {} }

/** The histograms of the passes, without an id in a label: `outcome` is a closed list. */
export function passMetrics(registry: Registry): PassMetrics {
  const duration = histogramOnce(registry, {
    name: 'raditi_turn_duration_seconds',
    help: 'Duration of a turn of the agent, its preparation included, by how it ended',
    labelNames: ['outcome'],
    buckets: [1, 5, 15, 30, 60, 120, 300, 600, 1_200, 1_800, 3_600, 7_200],
  })
  const wait = histogramOnce(registry, {
    name: 'raditi_turn_queue_wait_seconds',
    help: 'Wait of a pass of the agent in the queue agent-turns, from its job to a worker taking it',
    buckets: [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600, 1_800],
  })
  for (const outcome of turnDurationOutcomes) duration.zero({ outcome })
  return {
    turnEnded: (outcome, seconds) => duration.observe({ outcome }, Math.max(0, seconds)),
    queueWaited: (seconds) => wait.observe(Math.max(0, seconds)),
  }
}

/** The PassMetrics of the process, shared by the runner of passes and the worker of their queue. */
export const PASS_METRICS = Symbol('PASS_METRICS')
