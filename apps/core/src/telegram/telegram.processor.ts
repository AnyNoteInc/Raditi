import { OnWorkerEvent, Processor } from '@nestjs/bullmq'
import { Inject, Optional } from '@nestjs/common'
import type { Registry } from '@prometheus-io/client'
import {
  TELEGRAM_DELIVER_JOB,
  TELEGRAM_DIAGRAM_JOB,
  TELEGRAM_DIAGRAM_QUEUE,
  TELEGRAM_FORGET_JOB,
  TELEGRAM_PROGRESS_JOB,
  TELEGRAM_POLL_JOB,
  TELEGRAM_POLL_QUEUE,
  TELEGRAM_QUEUE,
  TELEGRAM_SEND_JOB,
  TELEGRAM_TOPIC_JOB,
  telegramDeliverJobSchema,
  telegramDiagramJobSchema,
  telegramForgetJobSchema,
  telegramProgressJobSchema,
  telegramSendJobSchema,
  telegramTopicJobSchema,
} from '@repo/domain'
import { errorMessage } from '@repo/observability'
import type { Job } from 'bullmq'

import { METRICS_REGISTRY } from '../metrics/metrics.tokens.ts'
import {
  notificationMetrics,
  type NotificationSent,
} from '../notifications/notification-metrics.ts'
import { CoreWorkerHost, parseJobPayload as parsed } from '../queue/worker-host.ts'
import {
  TELEGRAM_DIAGRAM_TRIES,
  TELEGRAM_DIAGRAM_WAIT_MS,
  TelegramDiagramPending,
  type TelegramJobs,
} from './telegram-jobs.ts'
import {
  telegramDiagramMetrics,
  telegramPollMetrics,
  type TelegramDiagramResult,
  type TelegramPollResult,
} from './telegram-metrics.ts'
import { TELEGRAM_JOBS } from './telegram.tokens.ts'

/**
 * Telegram takes about 30 messages a second from a bot. Its two queues of messages keep below it
 * together: a limiter of BullMQ counts the jobs of its own queue only.
 */
export const TELEGRAM_MESSAGES_PER_SECOND = 20
export const TELEGRAM_DIAGRAMS_PER_SECOND = 5

/** What a try of the picture of a diagram moves: the job and the counts of its results. */
interface DiagramTry {
  jobs: Pick<TelegramJobs, 'diagram'>
  sent: NotificationSent
  counted: (result: TelegramDiagramResult) => void
}

/**
 * A try of the picture of a diagram (docs/plan/113-document-diagrams.md, СД15). Its last try — of
 * the queue's, the last a picture is waited for (TELEGRAM_DIAGRAM_TRIES), or one past the wait of
 * the whole row (TELEGRAM_DIAGRAM_WAIT_MS from `since`) — sends the text of a diagram still not
 * drawn. A job without `since` waits from its own start, and hands it on. A wait for the picture
 * is no failed message.
 */
async function diagramTry(job: Job, work: DiagramTry): Promise<void> {
  const data = parsed(telegramDiagramJobSchema, job)
  const diagram = { ...data, since: data.since ?? job.timestamp }
  const tries = Math.min(job.opts?.attempts ?? 1, TELEGRAM_DIAGRAM_TRIES)
  const last =
    job.attemptsMade + 1 >= tries || Date.now() - diagram.since >= TELEGRAM_DIAGRAM_WAIT_MS
  try {
    const result = await work.jobs.diagram(diagram, last)
    work.counted(result)
    if (result !== 'skipped') work.sent('telegram', 'ok')
  } catch (error) {
    if (error instanceof TelegramDiagramPending) {
      work.counted('pending')
      throw error
    }
    work.counted('failed')
    work.sent('telegram', 'error')
    throw error
  }
}

/**
 * Works the queue `telegram` (docs/plan/80-telegram.md): the messages of the bot, retried by the
 * queue's backoff, one at a time and under TELEGRAM_MESSAGES_PER_SECOND. Logs carry the job name
 * and id, never the words.
 */
@Processor(TELEGRAM_QUEUE, {
  concurrency: 1,
  limiter: { max: TELEGRAM_MESSAGES_PER_SECOND, duration: 1_000 },
})
export class TelegramProcessor extends CoreWorkerHost {
  readonly #jobs: Pick<TelegramJobs, 'send' | 'deliver' | 'topic' | 'progress' | 'forget'>
  readonly #sent: NotificationSent

  constructor(
    @Inject(TELEGRAM_JOBS)
    jobs: Pick<TelegramJobs, 'send' | 'deliver' | 'topic' | 'progress' | 'forget'>,
    @Optional() @Inject(METRICS_REGISTRY) registry: Registry | null = null,
  ) {
    super(TELEGRAM_QUEUE)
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
        this.unknownJob(job)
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
    this.logFailedJob('Telegram', job, err)
  }
}

/**
 * Works the queue `telegram-diagrams` (docs/plan/113-document-diagrams.md, СД15): the pictures of
 * the diagrams of answers. A try draws the PNG in the browser worker (up to 30 s) and uploads it
 * (up to 60 s), so it has a worker of its own and never stands in front of the messages of the
 * queue `telegram`. One at a time: the chain of a row is in order anyway — each job puts the next
 * after its own was sent —, and a busy pool of the renderer is not asked twice at once.
 */
@Processor(TELEGRAM_DIAGRAM_QUEUE, {
  concurrency: 1,
  limiter: { max: TELEGRAM_DIAGRAMS_PER_SECOND, duration: 1_000 },
})
export class TelegramDiagramProcessor extends CoreWorkerHost {
  readonly #diagram: DiagramTry

  constructor(
    @Inject(TELEGRAM_JOBS) jobs: Pick<TelegramJobs, 'diagram'>,
    @Optional() @Inject(METRICS_REGISTRY) registry: Registry | null = null,
  ) {
    super(TELEGRAM_DIAGRAM_QUEUE)
    this.#diagram = {
      jobs,
      sent: notificationMetrics(registry),
      counted: telegramDiagramMetrics(registry),
    }
  }

  async process(job: Job): Promise<void> {
    if (job.name !== TELEGRAM_DIAGRAM_JOB) this.unknownJob(job)
    await diagramTry(job, this.#diagram)
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    // A picture not drawn yet: the next try looks again, nothing failed.
    if (err instanceof TelegramDiagramPending) return
    this.logger.warn(
      `Telegram diagram job ${job?.id ?? '?'} (attempt ${job?.attemptsMade ?? '?'}) ` +
        `failed: ${errorMessage(err)}`,
    )
  }
}

/**
 * Works the queue `telegram-updates`: the poll of the bot's updates, one at a time, one attempt —
 * the next tick reads again. Apart from the messages, so an update web is slow to take (a voice, a
 * file) never holds up a reply.
 */
@Processor(TELEGRAM_POLL_QUEUE, { concurrency: 1 })
export class TelegramPollProcessor extends CoreWorkerHost {
  readonly #jobs: Pick<TelegramJobs, 'poll'>
  readonly #polled: (result: TelegramPollResult) => void

  constructor(
    @Inject(TELEGRAM_JOBS) jobs: Pick<TelegramJobs, 'poll'>,
    @Optional() @Inject(METRICS_REGISTRY) registry: Registry | null = null,
  ) {
    super(TELEGRAM_POLL_QUEUE)
    this.#jobs = jobs
    this.#polled = telegramPollMetrics(registry)
  }

  async process(job: Job): Promise<void> {
    if (job.name !== TELEGRAM_POLL_JOB) this.unknownJob(job)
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
    this.warn('Telegram poll', err)
  }
}
