import { Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { errorMessage } from '@repo/observability'
import type { JobSchedulerTemplateOptions, Queue } from 'bullmq'

/** After a failed registration the schedulers are tried again this much later. */
export const JOB_SCHEDULER_RETRY_MS = 30_000

/**
 * The options of a tick that is only a poll: one attempt, gone from Redis at once; a failed one
 * stays an hour to be seen. The next tick reads the same rows again.
 */
export const POLL_TICK_OPTIONS = {
  attempts: 1,
  removeOnComplete: true,
  removeOnFail: { age: 60 * 60 },
} as const satisfies JobSchedulerTemplateOptions

/** One BullMQ job scheduler: its id in Redis, its interval and the job each tick makes. */
export interface ScheduledJob {
  id: string
  everyMs: number
  job: { name: string; data?: unknown; opts?: JobSchedulerTemplateOptions }
}

export interface JobSchedulerSpec {
  jobs: readonly ScheduledJob[]
  /** The warning of a failed registration, before «, next try in …». */
  notRegistered: string
  /** The log line once all of them stand. */
  registered: string
}

/**
 * Registers BullMQ job schedulers of a queue (the cron of core, spec §7): a scheduler lives in
 * Redis under its id, so every core process upserts the same ones and each tick still makes one
 * job, taken by one worker. The first job of a new scheduler runs at once; an upsert of an
 * existing one keeps its rhythm and takes a changed interval.
 *
 * Only with background work on: tests and tools compile core without Redis. The upserts are not
 * awaited by the start of the application — while Redis is away BullMQ holds its commands until
 * the connection is back, and core must come up and answer /health meanwhile. Each module names
 * its own subclass, its queue and its jobs.
 */
export abstract class BullJobScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  readonly #logger = new Logger(this.constructor.name)
  #retry: NodeJS.Timeout | undefined
  #stopping = false

  protected constructor(
    private readonly queue: Pick<Queue, 'upsertJobScheduler'>,
    private readonly background: boolean,
    private readonly spec: JobSchedulerSpec,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.background) return
    void this.register()
  }

  /**
   * Upserts the schedulers; resolves to whether all of them stand. A failure is logged and tried
   * again later, unless the application is stopping. Never rejects.
   */
  async register(): Promise<boolean> {
    if (this.#stopping) return false
    try {
      for (const { id, everyMs, job } of this.spec.jobs)
        await this.queue.upsertJobScheduler(id, { every: everyMs }, job)
    } catch (error) {
      if (this.#stopping) return false
      this.#logger.warn(
        `${this.spec.notRegistered}, next try in ${JOB_SCHEDULER_RETRY_MS / 1_000} s: ` +
          errorMessage(error),
      )
      this.#retry = setTimeout(() => void this.register(), JOB_SCHEDULER_RETRY_MS)
      this.#retry.unref()
      return false
    }
    this.#logger.log(this.spec.registered)
    return true
  }

  /**
   * Nothing to wait for: an upsert that is still held for a Redis that never came back is dropped
   * with the queue's connection (BullMqShutdownService). The schedulers stay in Redis for the next
   * start and for the other core processes.
   */
  onModuleDestroy(): void {
    this.#stopping = true
    clearTimeout(this.#retry)
  }
}
