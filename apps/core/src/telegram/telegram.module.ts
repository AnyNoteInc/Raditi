import { Logger, Module } from '@nestjs/common'
import { createBrowserWorkerClient } from '@repo/browser-link'
import type { PrismaClient } from '@repo/db'
import {
  TELEGRAM_DIAGRAM_JOB,
  TELEGRAM_DIAGRAM_QUEUE,
  TELEGRAM_PROGRESS_JOB,
  TELEGRAM_QUEUE,
  telegramDiagramJobId,
  type JobQueue,
} from '@repo/domain'
import { PRISMA } from '@repo/service-runtime'
import { createTelegramBotApi } from '@repo/telegram'

import type { CoreConfig } from '../config/config.ts'
import { CORE_CONFIG } from '../config/config.tokens.ts'
import { JOB_QUEUE } from '../queue/queue.tokens.ts'
import { TelegramJobs, type TelegramJobsDeps } from './telegram-jobs.ts'
import {
  TelegramDiagramProcessor,
  TelegramPollProcessor,
  TelegramProcessor,
} from './telegram.processor.ts'
import { TelegramScheduler } from './telegram-scheduler.ts'
import { TELEGRAM_JOBS } from './telegram.tokens.ts'

/**
 * The browser worker drawing the PNG of a kept diagram for Telegram
 * (docs/plan/113-document-diagrams.md, СД15); null — it is not configured, and the diagrams stay
 * their text in the messages.
 */
function diagramPngOf(config: CoreConfig): TelegramJobsDeps['diagrams'] {
  if (!config.browser) return null
  const client = createBrowserWorkerClient({
    baseUrl: config.browser.url,
    token: config.browser.token,
  })
  return { png: (request) => client.diagramPng(request) }
}

/**
 * The picture of a diagram of a row goes to a queue of its own (docs/plan/113-document-diagrams.md,
 * СД15): a PNG drawn and uploaded never holds up a message of the queue `telegram`. One job per
 * diagram of the row (`telegramDiagramJobId`).
 */
export function queueDiagramOf(queue: Pick<JobQueue, 'enqueue'>): TelegramJobsDeps['queueDiagram'] {
  return (job) =>
    queue.enqueue(TELEGRAM_DIAGRAM_QUEUE, TELEGRAM_DIAGRAM_JOB, job, {
      jobId: telegramDiagramJobId(job),
    })
}

/**
 * The bot of the chat in Telegram (docs/plan/80-telegram.md): the workers of the queues `telegram`
 * and `telegram-diagrams` (docs/plan/113-document-diagrams.md, СД15) and the scheduler of the poll
 * of its updates. AppModule imports it only with the bot configured.
 */
@Module({
  providers: [
    {
      provide: TELEGRAM_JOBS,
      useFactory: (prisma: PrismaClient, config: CoreConfig, queue: JobQueue) => {
        const telegram = config.telegram
        if (!telegram) throw new Error('TelegramModule needs TELEGRAM_BOT_TOKEN')
        const logger = new Logger('Telegram')
        return new TelegramJobs({
          prisma,
          bot: createTelegramBotApi({
            token: telegram.bot.botToken,
            proxyUrl: telegram.bot.proxyUrl,
          }),
          intake: { url: telegram.intakeUrl, secret: telegram.bot.webhookSecret },
          appUrl: config.billing.appUrl,
          logger: { log: (line) => logger.log(line), warn: (line) => logger.warn(line) },
          later: (job, delayMs) =>
            queue.enqueue(TELEGRAM_QUEUE, TELEGRAM_PROGRESS_JOB, job, {
              jobId: `${TELEGRAM_PROGRESS_JOB}:${job.taskId}:${job.chain ?? ''}:${job.tick ?? 0}`,
              delayMs,
            }),
          diagrams: diagramPngOf(config),
          queueDiagram: queueDiagramOf(queue),
        })
      },
      inject: [PRISMA, CORE_CONFIG, JOB_QUEUE],
    },
    TelegramProcessor,
    TelegramDiagramProcessor,
    TelegramPollProcessor,
    TelegramScheduler,
  ],
})
export class TelegramModule {}
