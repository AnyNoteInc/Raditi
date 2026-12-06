import { OnWorkerEvent, Processor } from '@nestjs/bullmq'
import { Inject } from '@nestjs/common'
import type { Job } from 'bullmq'

import { CoreWorkerHost } from '../queue/worker-host.ts'
import { BILLING_QUEUE, BillingJobs, isRenewalJob } from './billing-jobs.ts'

/**
 * Works the billing queue: every job is one renewal pass, named by the job (the schedulers of
 * BillingScheduler produce them). One pass at a time in this process; another core process
 * may run the same pass meanwhile, and the passes are written for that. A pass that fails —
 * the database is away — is not retried by BullMQ: the next tick does the same work. A closing
 * worker ends the pass after the row it is at.
 */
@Processor(BILLING_QUEUE, { concurrency: 1 })
export class BillingProcessor extends CoreWorkerHost {
  constructor(@Inject(BillingJobs) private readonly jobs: Pick<BillingJobs, 'run'>) {
    super(BILLING_QUEUE)
  }

  async process(job: Job): Promise<void> {
    if (!isRenewalJob(job.name)) this.unknownJob(job)
    await this.jobs.run(job.name, this.shutdown)
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.warn(`billing ${job?.name ?? '?'} failed`, err)
  }
}
