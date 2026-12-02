import { Gauge, type Registry } from '@prometheus-io/client'
import { queueNames, type QueueName } from '@repo/domain'
import type { Queue } from 'bullmq'

/** The states of a job the dashboards show; `paused` — the waiting jobs of a paused queue. */
export const queueJobStates = [
  'waiting',
  'active',
  'delayed',
  'failed',
  'prioritized',
  'paused',
] as const
export type QueueJobState = (typeof queueJobStates)[number]

/** What the metrics read of a BullMQ queue. */
export type CountedQueue = Pick<Queue, 'getJobCounts' | 'isPaused' | 'getJobs'>

interface QueueCount {
  jobs: Record<QueueJobState, number>
  oldestWaiting: number
}

/**
 * The jobs of every BullMQ queue of core (`queueNames`, a closed list: the label `queue`) by state,
 * and the age of the oldest waiting job. Counted by OpsMetricsRuntime every few seconds, never on a
 * scrape; a failed count keeps the last one.
 */
export class QueueMetrics {
  #counts: ReadonlyMap<QueueName, QueueCount> | null = null

  constructor(
    private readonly queues: ReadonlyMap<QueueName, CountedQueue>,
    private readonly now: () => number = Date.now,
  ) {}

  async refresh(): Promise<void> {
    const counted = await Promise.all(
      [...this.queues].map(async ([name, queue]) => [name, await this.#count(queue)] as const),
    )
    this.#counts = new Map(counted)
  }

  async #count(queue: CountedQueue): Promise<QueueCount> {
    const [counts, paused, [oldest]] = await Promise.all([
      queue.getJobCounts('waiting', 'active', 'delayed', 'failed', 'prioritized'),
      queue.isPaused(),
      // Oldest first: the head of the waiting list.
      queue.getJobs(['waiting'], 0, 0, true),
    ])
    const waiting = counts.waiting ?? 0
    // A delayed job waits from the end of its delay, not from its addition.
    const since = oldest ? oldest.timestamp + (oldest.delay ?? 0) : null
    return {
      jobs: {
        waiting,
        active: counts.active ?? 0,
        delayed: counts.delayed ?? 0,
        failed: counts.failed ?? 0,
        prioritized: counts.prioritized ?? 0,
        paused: paused ? waiting : 0,
      },
      oldestWaiting: since === null ? 0 : Math.max(0, (this.now() - since) / 1_000),
    }
  }

  register(registry: Registry): void {
    const counts = () => this.#counts
    new Gauge({
      name: 'raditi_queue_jobs',
      help: 'Jobs of the BullMQ queues of core by state; paused — the waiting jobs of a paused queue',
      labelNames: ['queue', 'state'],
      registers: [registry],
      collect() {
        const counted = counts()
        if (counted === null) return
        for (const queue of queueNames) {
          const count = counted.get(queue)
          if (!count) continue
          for (const state of queueJobStates) this.set({ queue, state }, count.jobs[state])
        }
      },
    })
    new Gauge({
      name: 'raditi_queue_oldest_waiting_seconds',
      help: 'Seconds the oldest waiting job of a BullMQ queue of core has waited; 0 when none',
      labelNames: ['queue'],
      registers: [registry],
      collect() {
        const counted = counts()
        if (counted === null) return
        for (const queue of queueNames) {
          const count = counted.get(queue)
          if (count) this.set({ queue }, count.oldestWaiting)
        }
      },
    })
  }
}
