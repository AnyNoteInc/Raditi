import { OnWorkerEvent, WorkerHost } from '@nestjs/bullmq'
import { Logger } from '@nestjs/common'
import { errorMessage, throttledLogger, type ThrottledLog } from '@repo/observability'
import { UnrecoverableError, type Job } from 'bullmq'
import type { z } from 'zod'

/** A payload that does not pass its schema never will: no retry. */
export function parseJobPayload<T>(schema: z.ZodType<T>, job: Pick<Job, 'name' | 'data'>): T {
  const data = schema.safeParse(job.data)
  if (!data.success) throw new UnrecoverableError(`Invalid ${job.name} payload`)
  return data.data
}

/**
 * The processor of a queue of core: its logger, a throttled warning, the errors of its worker and
 * a signal that aborts when the worker is closing. Every handler reads its state from PostgreSQL;
 * job data and logs carry ids only, never the content.
 */
export abstract class CoreWorkerHost extends WorkerHost {
  protected readonly logger = new Logger(this.constructor.name)
  /** One line per source a minute: a worker without Redis fails every tick. */
  protected readonly warn: ThrottledLog = throttledLogger((line) => this.logger.warn(line))
  readonly #shutdown = new AbortController()

  protected constructor(private readonly queueName: string) {
    super()
  }

  /** Aborts when the worker closes: a long job ends after the row it is at. */
  protected get shutdown(): AbortSignal {
    return this.#shutdown.signal
  }

  /** A job this build does not know (left by another version) cannot succeed later. */
  protected unknownJob(job: Job): never {
    throw new UnrecoverableError(`Unknown ${this.queueName} job "${job.name}"`)
  }

  /** `<label> job <name> (job <id>, attempt <n>) failed: <message>`, never the payload. */
  protected logFailedJob(label: string, job: Job | undefined, err: unknown): void {
    this.logger.warn(
      `${label} job ${job?.name ?? '?'} (job ${job?.id ?? '?'}, attempt ${job?.attemptsMade ?? '?'}) ` +
        `failed: ${errorMessage(err)}`,
    )
  }

  /** The worker is closing and waits for its jobs: they stop early instead of holding it. */
  @OnWorkerEvent('closing')
  onClosing(): void {
    this.#shutdown.abort()
  }

  @OnWorkerEvent('error')
  onError(err: Error): void {
    this.warn(`worker ${this.queueName}`, err)
  }
}
