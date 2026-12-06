import { InjectQueue } from '@nestjs/bullmq'
import { Inject, Injectable } from '@nestjs/common'
import type { Queue } from 'bullmq'

import { BACKGROUND_JOBS } from '../config/config.tokens.ts'
import { BullJobScheduler, POLL_TICK_OPTIONS } from '../queue/job-scheduler.ts'
import { LEAD_POLL_JOB, LEADS_QUEUE } from './leads-jobs.ts'

/** The id of the job scheduler of the poll: one for all core processes. */
export const LEADS_POLL_SCHEDULER_ID = 'leads.poll'
/** How often the presses of «Обработано» are read. */
export const LEADS_POLL_EVERY_MS = 5_000

/** Registers the poll of the bot of leads; the next tick reads the same updates. */
@Injectable()
export class LeadsScheduler extends BullJobScheduler {
  constructor(
    @InjectQueue(LEADS_QUEUE) queue: Pick<Queue, 'upsertJobScheduler'>,
    @Inject(BACKGROUND_JOBS) background: boolean,
  ) {
    super(queue, background, {
      jobs: [
        {
          id: LEADS_POLL_SCHEDULER_ID,
          everyMs: LEADS_POLL_EVERY_MS,
          job: { name: LEAD_POLL_JOB, opts: POLL_TICK_OPTIONS },
        },
      ],
      notRegistered: 'The poll of leads is not registered',
      registered: `The bot of leads reads its buttons every ${LEADS_POLL_EVERY_MS / 1_000} s`,
    })
  }
}
