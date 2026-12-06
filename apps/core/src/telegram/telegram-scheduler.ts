import { InjectQueue } from '@nestjs/bullmq'
import { Inject, Injectable } from '@nestjs/common'
import { TELEGRAM_POLL_JOB, TELEGRAM_POLL_QUEUE } from '@repo/domain'
import type { Queue } from 'bullmq'

import { BACKGROUND_JOBS } from '../config/config.tokens.ts'
import { BullJobScheduler, POLL_TICK_OPTIONS } from '../queue/job-scheduler.ts'

/** The id of the job scheduler of the poll: one for all core processes. */
export const TELEGRAM_POLL_SCHEDULER_ID = 'telegram.poll'
/** How often the updates of the bot of the chat are read: a client waits at most this for an answer. */
export const TELEGRAM_POLL_EVERY_MS = 2_000

/** Registers the poll of the bot of the chat (docs/plan/80-telegram.md); the next tick reads the same updates. */
@Injectable()
export class TelegramScheduler extends BullJobScheduler {
  constructor(
    @InjectQueue(TELEGRAM_POLL_QUEUE) queue: Pick<Queue, 'upsertJobScheduler'>,
    @Inject(BACKGROUND_JOBS) background: boolean,
  ) {
    super(queue, background, {
      jobs: [
        {
          id: TELEGRAM_POLL_SCHEDULER_ID,
          everyMs: TELEGRAM_POLL_EVERY_MS,
          job: { name: TELEGRAM_POLL_JOB, opts: POLL_TICK_OPTIONS },
        },
      ],
      notRegistered: 'The poll of the bot of the chat is not registered',
      registered: `The bot of the chat reads its updates every ${TELEGRAM_POLL_EVERY_MS / 1_000} s`,
    })
  }
}
