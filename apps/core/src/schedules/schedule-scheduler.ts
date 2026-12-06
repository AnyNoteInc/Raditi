import { InjectQueue } from '@nestjs/bullmq'
import { Inject, Injectable } from '@nestjs/common'
import { SCHEDULE_QUEUE, SCHEDULE_TICK_JOB } from '@repo/domain'
import type { Queue } from 'bullmq'

import { BACKGROUND_JOBS } from '../config/config.tokens.ts'
import { BullJobScheduler, POLL_TICK_OPTIONS } from '../queue/job-scheduler.ts'

/** The id of the job scheduler of the tick: one for all core processes. */
export const SCHEDULE_TICK_SCHEDULER_ID = 'schedule.tick'
/** How often the due scheduled tasks are claimed (Зп19): a run starts at most this late. */
export const SCHEDULE_TICK_EVERY_MS = 60_000

/**
 * Registers the tick of the scheduled tasks (docs/plan/82-scheduled-tasks.md, Зп19); the next tick
 * claims the same rows. SchedulesModule is imported only with the intake of web configured.
 */
@Injectable()
export class ScheduleScheduler extends BullJobScheduler {
  constructor(
    @InjectQueue(SCHEDULE_QUEUE) queue: Pick<Queue, 'upsertJobScheduler'>,
    @Inject(BACKGROUND_JOBS) background: boolean,
  ) {
    super(queue, background, {
      jobs: [
        {
          id: SCHEDULE_TICK_SCHEDULER_ID,
          everyMs: SCHEDULE_TICK_EVERY_MS,
          job: { name: SCHEDULE_TICK_JOB, opts: POLL_TICK_OPTIONS },
        },
      ],
      notRegistered: 'The tick of scheduled tasks is not registered',
      registered: `Scheduled tasks are claimed every ${SCHEDULE_TICK_EVERY_MS / 1_000} s`,
    })
  }
}
