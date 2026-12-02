import { Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { throttledLogger } from '@repo/observability'

/** How often the gauges of the state of the platform are counted again. */
export const OPS_METRICS_REFRESH_MS = 15_000

/** A source of gauges counted in the background: the tasks, the queues, the outbox. */
export interface RefreshedMetrics {
  readonly name: string
  refresh(): Promise<void>
}

/**
 * Counts the gauges of the state of the platform (docs/plan/112-tech-dashboards.md, §3.6) every
 * OPS_METRICS_REFRESH_MS in the process that runs the workers, one pass at a time: a scrape reads
 * the last count, never the database or Redis. A source that fails keeps its last count, and its
 * failure is logged once a minute at most; the others are counted all the same.
 */
export class OpsMetricsRuntime implements OnApplicationBootstrap, OnModuleDestroy {
  readonly #logger = new Logger('OpsMetrics')
  readonly #warn = throttledLogger((line) => this.#logger.warn(line))
  #timer: NodeJS.Timeout | undefined
  #pass: Promise<void> | undefined

  constructor(
    private readonly sources: readonly RefreshedMetrics[],
    private readonly background: boolean,
    private readonly everyMs = OPS_METRICS_REFRESH_MS,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.background) return
    void this.refresh()
    this.#timer = setInterval(() => void this.refresh(), this.everyMs)
    this.#timer.unref()
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.#timer)
    await this.#pass
  }

  /** One pass over every source; a call while one runs joins it. Never rejects. */
  refresh(): Promise<void> {
    this.#pass ??= Promise.all(
      this.sources.map((source) =>
        source.refresh().catch((error: unknown) => this.#warn(`metrics ${source.name}`, error)),
      ),
    )
      .then(() => undefined)
      .finally(() => (this.#pass = undefined))
    return this.#pass
  }
}
