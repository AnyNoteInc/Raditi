import { OnWorkerEvent, Processor } from '@nestjs/bullmq'
import { Inject } from '@nestjs/common'
import type { QueueName } from '@repo/domain'
import { QUICK_EDIT_JOB, quickEditJobSchema } from '@repo/domain/artifacts'
import { errorMessage } from '@repo/observability'
import type { Job } from 'bullmq'

import { CoreWorkerHost, parseJobPayload } from '../queue/worker-host.ts'
import type { QuickEditRunner } from './quick-edit-runner.ts'
import { QUICK_EDIT_RUNNER } from './quick-edits.tokens.ts'

const ARTIFACT_EDITS_QUEUE = 'artifact-edits' satisfies QueueName

/**
 * Works the queue `artifact-edits` (docs/plan/98-quick-edits.md): one quick edit per job, one try —
 * a lost one is ended by the sweeper. Many at a time: each mostly waits for the model. Logs carry
 * the job id, never the content.
 */
@Processor(ARTIFACT_EDITS_QUEUE, { concurrency: 32, lockDuration: 60_000, maxStalledCount: 0 })
export class QuickEditsProcessor extends CoreWorkerHost {
  constructor(@Inject(QUICK_EDIT_RUNNER) private readonly runner: Pick<QuickEditRunner, 'run'>) {
    super(ARTIFACT_EDITS_QUEUE)
  }

  async process(job: Job): Promise<void> {
    if (job.name !== QUICK_EDIT_JOB) this.unknownJob(job)
    await this.runner.run(parseJobPayload(quickEditJobSchema, job).quickEditId)
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.warn(`Quick edit job ${job?.id ?? '?'} failed: ${errorMessage(err)}`)
  }
}
