import { InjectQueue } from '@nestjs/bullmq'
import { Inject, Injectable } from '@nestjs/common'
import { renewalJobs, type RenewalJob } from '@repo/billing'
import type { Queue } from 'bullmq'

import type { CoreConfig } from '../config/config.ts'
import { BACKGROUND_JOBS, CORE_CONFIG } from '../config/config.tokens.ts'
import { BullJobScheduler } from '../queue/job-scheduler.ts'
import { BILLING_QUEUE } from './billing-jobs.ts'

/** The id of the job scheduler of a pass: one per pass for all core processes. */
export const billingSchedulerId = (job: RenewalJob) => `billing.${job}`

/**
 * Registers the job schedulers of the renewal passes — the cron of billing (spec §7): one per
 * pass, every BILLING_TICK_SECONDS. The options of the jobs are the defaults of the queue
 * (queues.ts).
 */
@Injectable()
export class BillingScheduler extends BullJobScheduler {
  constructor(
    @InjectQueue(BILLING_QUEUE) queue: Pick<Queue, 'upsertJobScheduler'>,
    @Inject(CORE_CONFIG) config: Pick<CoreConfig, 'billing'>,
    @Inject(BACKGROUND_JOBS) background: boolean,
  ) {
    const everyMs = config.billing.tickSeconds * 1_000
    super(queue, background, {
      jobs: renewalJobs.map((job) => ({
        id: billingSchedulerId(job),
        everyMs,
        job: { name: job },
      })),
      notRegistered: 'Billing schedulers are not registered',
      registered: `Renewal passes (${renewalJobs.join(', ')}) run every ${everyMs / 1_000} s`,
    })
  }
}
