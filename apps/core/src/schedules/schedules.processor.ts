import { OnWorkerEvent, Processor } from '@nestjs/bullmq'
import { Inject } from '@nestjs/common'
import {
  SCHEDULE_QUEUE,
  SCHEDULE_START_JOB,
  SCHEDULE_TICK_JOB,
  scheduleLimits,
  scheduleStartJobSchema,
} from '@repo/domain'
import type { Job } from 'bullmq'

import { CoreWorkerHost, parseJobPayload } from '../queue/worker-host.ts'
import type { ScheduleStart } from './schedule-start.ts'
import type { ScheduleTick } from './schedule-tick.ts'
import { SCHEDULE_START, SCHEDULE_TICK } from './schedules.tokens.ts'

/**
 * Works the queue `schedules` (docs/plan/82-scheduled-tasks.md, Зп19–Зп21): `schedule.tick` claims
 * the due tasks (one attempt: the next tick does the same work), `schedule.start` hands one run to
 * web (retried by the queue's backoff; the last attempt gives the run up). A few at a time: a start
 * waits up to a minute for web, and a tick must not wait behind them. A closing worker ends the
 * tick after the task it is at; a start gives its post up and is tried again by the next core.
 * Logs carry the job name and id, never the words of a task.
 */
@Processor(SCHEDULE_QUEUE, { concurrency: 4 })
export class SchedulesProcessor extends CoreWorkerHost {
  constructor(
    @Inject(SCHEDULE_TICK) private readonly tick: Pick<ScheduleTick, 'run'>,
    @Inject(SCHEDULE_START) private readonly start: Pick<ScheduleStart, 'run'>,
  ) {
    super(SCHEDULE_QUEUE)
  }

  async process(job: Job): Promise<void> {
    if (job.name === SCHEDULE_TICK_JOB) {
      await this.tick.run(this.shutdown)
      return
    }
    if (job.name !== SCHEDULE_START_JOB) this.unknownJob(job)
    await this.start.run(
      parseJobPayload(scheduleStartJobSchema, job),
      { made: job.attemptsMade, max: job.opts.attempts ?? scheduleLimits.startAttempts },
      this.shutdown,
    )
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    // A tick fails every minute while the database is away: one line a minute, not one a tick.
    if (job?.name === SCHEDULE_TICK_JOB) this.warn('Schedule tick', err)
    else this.logFailedJob('Schedules', job, err)
  }
}
