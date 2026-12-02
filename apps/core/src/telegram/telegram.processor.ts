import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq'
import { Inject, Logger, Optional } from '@nestjs/common'
import type { Registry } from '@prometheus-io/client'
import {
  TELEGRAM_DELIVER_JOB,
  TELEGRAM_FORGET_JOB,
  TELEGRAM_PROGRESS_JOB,
  TELEGRAM_POLL_JOB,
  TELEGRAM_POLL_QUEUE,
  TELEGRAM_QUEUE,
  TELEGRAM_SEND_JOB,
  TELEGRAM_TOPIC_JOB,
  telegramDeliverJobSchema,
  telegramForgetJobSchema,
  telegramProgressJobSchema,
  telegramSendJobSchema,
  telegramTopicJobSchema,
} from '@repo/domain'
import { errorMessage, throttledLogger } from '@repo/observability'
import { UnrecoverableError, type Job } from 'bullmq'
import type { z } from 'zod'

import { METRICS_REGISTRY } from '../metrics/metrics.tokens.ts'
import {
  notificationMetrics,
  type NotificationSent,
} from '../notifications/notification-metrics.ts'
import type { TelegramJobs } from './telegram-jobs.ts'
import { telegramPollMetrics, type TelegramPollResult } from './telegram-metrics.ts'
import { TELEGRAM_JOBS } from './telegram.tokens.ts'

function parsed<T>(schema: z.ZodType<T>, job: Job): T {
  const data = schema.safeParse(job.data)
  if (!data.success) throw new UnrecoverableError(`Invalid ${job.name} job`)
  return data.data
}

/**
 * Works the queue `telegram` (docs/plan/80-telegram.md): the messages of the bot, retried by the
 * queue's backoff.
 * Telegram takes about 30 messages a second from a bot: the worker keeps below it. Logs carry the
 * job name and id, never the words.
 */
@Processor(TELEGRAM_QUEUE, { concurrency: 1, limiter: { max: 25, duration: 1_000 } })
export class TelegramProcessor extends WorkerHost {
  readonly #logger = new Logger(TelegramProcessor.name)
  readonly #jobs: Pick<TelegramJobs, 'send' | 'deliver' | 'topic' | 'progress' | 'forget'>
  readonly #warn = throttledLogger((line) => this.#logger.warn(line))
  readonly #sent: NotificationSent

  constructor(
    @Inject(TELEGRAM_JOBS)
    jobs: Pick<TelegramJobs, 'send' | 'deliver' | 'topic' | 'progress' | 'forget'>,
    @Optional() @Inject(METRICS_REGISTRY) registry: Registry | null = null,
  ) {
    super()
    this.#jobs = jobs
    this.#sent = notificationMetrics(registry)
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case TELEGRAM_SEND_JOB: {
        const send = parsed(telegramSendJobSchema, job)
        await this.#counted(this.#jobs.send(send))
        return
      }
      case TELEGRAM_DELIVER_JOB: {
        const deliver = parsed(telegramDeliverJobSchema, job)
        await this.#counted(this.#jobs.deliver(deliver), (sent) => sent === 'sent')
        return
      }
      case TELEGRAM_TOPIC_JOB:
        await this.#jobs.topic(parsed(telegramTopicJobSchema, job))
        return
      case TELEGRAM_PROGRESS_JOB:
        await this.#jobs.progress(parsed(telegramProgressJobSchema, job))
        return
      case TELEGRAM_FORGET_JOB:
        await this.#jobs.forget(parsed(telegramForgetJobSchema, job))
        return
      default:
        throw new UnrecoverableError(`Unknown telegram job "${job.name}"`)
    }
  }

  /**
   * A message of the bot to a client (`raditi_notifications_total{channel="telegram"}`): every
   * try, a retry counts again; a delivery with nothing to send is not a message.
   */
  async #counted<T>(sending: Promise<T>, told: (answer: T) => boolean = () => true): Promise<T> {
    try {
      const answer = await sending
      if (told(answer)) this.#sent('telegram', 'ok')
      return answer
    } catch (error) {
      this.#sent('telegram', 'error')
      throw error
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.#logger.warn(
      `Telegram job ${job?.name ?? '?'} (job ${job?.id ?? '?'}, attempt ${job?.attemptsMade ?? '?'}) ` +
        `failed: ${errorMessage(err)}`,
    )
  }

  @OnWorkerEvent('error')
  onError(err: Error): void {
    this.#warn(`worker ${TELEGRAM_QUEUE}`, err)
  }
}

/**
 * Works the queue `telegram-updates`: the poll of the bot's updates, one at a time, one attempt —
 * the next tick reads again. Apart from the messages, so an update web is slow to take (a voice, a
 * file) never holds up a reply.
 */
@Processor(TELEGRAM_POLL_QUEUE, { concurrency: 1 })
export class TelegramPollProcessor extends WorkerHost {
  readonly #jobs: Pick<TelegramJobs, 'poll'>
  readonly #warn = throttledLogger((line) => new Logger(TelegramPollProcessor.name).warn(line))
  readonly #polled: (result: TelegramPollResult) => void

  constructor(
    @Inject(TELEGRAM_JOBS) jobs: Pick<TelegramJobs, 'poll'>,
    @Optional() @Inject(METRICS_REGISTRY) registry: Registry | null = null,
  ) {
    super()
    this.#jobs = jobs
    this.#polled = telegramPollMetrics(registry)
  }

  async process(job: Job): Promise<void> {
    if (job.name !== TELEGRAM_POLL_JOB)
      throw new UnrecoverableError(`Unknown telegram poll job "${job.name}"`)
    try {
      await this.#jobs.poll()
    } catch (error) {
      this.#polled('error')
      throw error
    }
    this.#polled('ok')
  }

  // The poll fails every tick while the proxies are away: one line a minute, not one a tick.
  @OnWorkerEvent('failed')
  onFailed(_job: Job | undefined, err: Error): void {
    this.#warn('Telegram poll', err)
  }

  @OnWorkerEvent('error')
  onError(err: Error): void {
    this.#warn(`worker ${TELEGRAM_POLL_QUEUE}`, err)
  }
}
