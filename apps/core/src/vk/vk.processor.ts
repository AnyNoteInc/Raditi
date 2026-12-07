import { OnWorkerEvent, Processor } from '@nestjs/bullmq'
import { Inject } from '@nestjs/common'
import { vkActionPayloadSchema, vkJobNames, vkNotifyPayloadSchema } from '@repo/domain'
import { errorMessage } from '@repo/observability'
import type { Job } from 'bullmq'

import { CoreWorkerHost, parseJobPayload } from '../queue/worker-host.ts'
import type { VkActions } from './vk-actions.ts'
import type { VkNotify } from './vk-notify.ts'
import { VK_ACTIONS, VK_NOTIFY, VK_QUEUE } from './vk.tokens.ts'

/**
 * Works the queue `vk` (docs/plan/99-vk-community.md, §3.3): a press of «Опубликовать» on a card of
 * VK, and the notices of new comments (slice 99.6). One attempt (ВК9): a call that went out and did
 * not answer is `lost`, never sent twice. Job data holds the id of the row only; logs carry the job
 * name and id, never a key or a text.
 */
@Processor(VK_QUEUE, { concurrency: 2 })
export class VkProcessor extends CoreWorkerHost {
  constructor(
    @Inject(VK_ACTIONS) private readonly actions: Pick<VkActions, 'run'>,
    @Inject(VK_NOTIFY) private readonly notify: Pick<VkNotify, 'run'>,
  ) {
    super(VK_QUEUE)
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case vkJobNames.action:
        return this.actions.run(parseJobPayload(vkActionPayloadSchema, job).actionId)
      // A new comment in a community (slice 99.6): one notice to one owner or admin.
      case vkJobNames.notify:
        return this.notify.run(parseJobPayload(vkNotifyPayloadSchema, job))
      default:
        this.unknownJob(job)
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.warn(`vk_job_failed name=${job?.name ?? '?'} id=${job?.id ?? '?'}`, errorMessage(error))
  }
}
