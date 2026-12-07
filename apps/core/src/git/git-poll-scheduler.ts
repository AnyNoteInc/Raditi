import { InjectQueue } from '@nestjs/bullmq'
import { Inject, Injectable } from '@nestjs/common'
import { gitJobNames, REPO_POLL_EVERY_MS } from '@repo/domain'
import type { Queue } from 'bullmq'

import { BACKGROUND_JOBS } from '../config/config.tokens.ts'
import { BullJobScheduler, POLL_TICK_OPTIONS } from '../queue/job-scheduler.ts'
import { GIT_QUEUE } from './git.tokens.ts'

/** The id of the job scheduler of `git.poll`: one for all core processes. */
export const GIT_POLL_SCHEDULER_ID = 'git.poll'

/**
 * Registers the tick of `git.poll` (docs/plan/84-projects.md, ПР17, §4.3; slice 84.21); the next
 * one reads the rows again. Builds change in the chat without a reload and without webhooks (Э10).
 */
@Injectable()
export class GitPollScheduler extends BullJobScheduler {
  constructor(
    @InjectQueue(GIT_QUEUE) queue: Pick<Queue, 'upsertJobScheduler'>,
    @Inject(BACKGROUND_JOBS) background: boolean,
  ) {
    super(queue, background, {
      jobs: [
        {
          id: GIT_POLL_SCHEDULER_ID,
          everyMs: REPO_POLL_EVERY_MS,
          job: { name: gitJobNames.poll, data: {}, opts: POLL_TICK_OPTIONS },
        },
      ],
      notRegistered: 'The poll of builds is not registered',
      registered: `Builds of repositories are polled every ${REPO_POLL_EVERY_MS / 1_000} s`,
    })
  }
}
