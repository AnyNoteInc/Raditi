import { OnWorkerEvent, Processor } from '@nestjs/bullmq'
import { Inject } from '@nestjs/common'
import type { Job } from 'bullmq'
import { z } from 'zod'

import { CoreWorkerHost, parseJobPayload } from '../queue/worker-host.ts'
import { LEAD_POLL_JOB, LEAD_SEND_JOB, LEADS_QUEUE, type LeadsJobs } from './leads-jobs.ts'
import { LEADS_JOBS } from './leads.tokens.ts'

const sendData = z.object({ leadId: z.uuid() })

/**
 * Works the queue of leads: `lead.send` posts one lead (retried by the queue's backoff),
 * `lead.poll` reads the presses of «Обработано» (one attempt: the next tick reads again). One job
 * at a time in this process. Logs carry the job name and id, never the lead.
 */
@Processor(LEADS_QUEUE, { concurrency: 1 })
export class LeadsProcessor extends CoreWorkerHost {
  constructor(@Inject(LEADS_JOBS) private readonly jobs: Pick<LeadsJobs, 'send' | 'poll'>) {
    super(LEADS_QUEUE)
  }

  async process(job: Job): Promise<void> {
    if (job.name === LEAD_POLL_JOB) {
      await this.jobs.poll()
      return
    }
    if (job.name !== LEAD_SEND_JOB) this.unknownJob(job)
    await this.jobs.send(parseJobPayload(sendData, job).leadId)
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    // The poll fails every tick while Telegram is away: one line a minute, not one a tick.
    if (job?.name === LEAD_POLL_JOB) this.warn('Leads poll', err)
    else this.logFailedJob('Leads', job, err)
  }
}
