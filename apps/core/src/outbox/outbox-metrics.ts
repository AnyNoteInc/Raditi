import { Gauge, type Registry } from '@prometheus-io/client'
import type { PrismaClient } from '@repo/db'
import { queueNames, type QueueName } from '@repo/domain'

import { counterOnce } from '../metrics/metric-once.ts'

/**
 * The rows of outbox_events still to publish and the age of the oldest of them: counted by
 * OpsMetricsRuntime every few seconds, never on a scrape; a failed count keeps the last one. The
 * index `outbox_events (status, available_at)` keeps the statement cheap.
 */
export class OutboxBacklogMetrics {
  #pending: number | null = null
  #oldest: number | null = null

  constructor(private readonly db: Pick<PrismaClient, '$queryRaw'>) {}

  async refresh(): Promise<void> {
    const [row] = await this.db.$queryRaw<Array<{ pending: bigint | number; age: number | null }>>`
      SELECT count(*) AS pending,
        EXTRACT(EPOCH FROM (now() - min(created_at)))::float8 AS age
      FROM outbox_events WHERE status = 'pending'`
    this.#pending = Number(row?.pending ?? 0)
    this.#oldest = Math.max(0, row?.age ?? 0)
  }

  register(registry: Registry): void {
    const pending = () => this.#pending
    const oldest = () => this.#oldest
    new Gauge({
      name: 'raditi_outbox_pending',
      help: 'Rows of the outbox not published to their queue yet',
      registers: [registry],
      collect() {
        const value = pending()
        if (value !== null) this.set(value)
      },
    })
    new Gauge({
      name: 'raditi_outbox_oldest_pending_seconds',
      help: 'Seconds since the oldest unpublished row of the outbox was written; 0 when none',
      registers: [registry],
      collect() {
        const value = oldest()
        if (value !== null) this.set(value)
      },
    })
  }
}

export const outboxDeliveryResults = ['ok', 'error'] as const
export type OutboxDeliveryResult = (typeof outboxDeliveryResults)[number]

/** Counts one publish of a row of the outbox. */
export type OutboxDeliveries = (topic: string, result: OutboxDeliveryResult) => void

/**
 * `raditi_outbox_deliveries_total{type,result}`: every try of the relay to publish a row. The job
 * name of a row (`outbox_events.type`) is free text, so `type` is its topic — the queue, a closed
 * list (`queueNames`); a row of an unknown topic is `other`.
 */
export function outboxDeliveries(registry: Registry): OutboxDeliveries {
  const counter = counterOnce(registry, {
    name: 'raditi_outbox_deliveries_total',
    help: 'Tries of the outbox relay to publish a row, by the queue of the row and result',
    labelNames: ['type', 'result'],
  })
  return (topic, result) =>
    counter.inc({
      type: (queueNames as readonly string[]).includes(topic) ? (topic as QueueName) : 'other',
      result,
    })
}
