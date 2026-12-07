import { OnWorkerEvent, Processor } from '@nestjs/bullmq'
import { Inject } from '@nestjs/common'
import {
  gitActionPayloadSchema,
  gitCiLintPayloadSchema,
  gitConnectionSyncPayloadSchema,
  gitDeployActionsPayloadSchema,
  gitHookCreatePayloadSchema,
  gitHookRemovePayloadSchema,
  gitJobNames,
  gitLogPayloadSchema,
  gitPollPayloadSchema,
  gitRefreshPayloadSchema,
  gitRepoAttachPayloadSchema,
  gitRepoTreePayloadSchema,
  gitRepoForgetPayloadSchema,
  gitRepoInspectPayloadSchema,
} from '@repo/domain'
import { errorMessage } from '@repo/observability'
import type { Job } from 'bullmq'

import { CoreWorkerHost, parseJobPayload } from '../queue/worker-host.ts'
import type { GitJobs } from './git-jobs.ts'
import { GIT_JOBS, GIT_QUEUE, REPO_ACTIONS, REPO_CI, REPO_HOOKS } from './git.tokens.ts'
import type { RepoActions } from './repo-actions.ts'
import type { RepoCi } from './repo-ci.ts'
import type { RepoHooks } from './repo-hooks.ts'

/**
 * Works the queue `git` (docs/plan/84-projects.md, §4.3): the check of a connection, the branches
 * of a repository and the first fetch of the repository of a project; since 84.26 also the hints of
 * webhooks, the hooks of GitLab projects and the paths of the main branch for `@`. One attempt each: a failed
 * job is put again by the client's «Обновить» or its next look. Job data holds ids only; logs carry
 * the job name and id, never a token or a path of the client.
 */
@Processor(GIT_QUEUE, { concurrency: 2 })
export class GitProcessor extends CoreWorkerHost {
  readonly #jobs: Pick<
    GitJobs,
    | 'syncConnection'
    | 'inspectRepository'
    | 'attachRepository'
    | 'forgetRepository'
    | 'lintBranch'
    | 'sweep'
    | 'repoTree'
  >
  readonly #actions: Pick<RepoActions, 'run' | 'sweep'>
  readonly #ci: Pick<RepoCi, 'tick' | 'poll' | 'fetchLog' | 'syncDeployActions' | 'refresh'>
  readonly #hooks: Pick<RepoHooks, 'create' | 'remove' | 'tick'>

  constructor(
    @Inject(GIT_JOBS)
    jobs: Pick<
      GitJobs,
      | 'syncConnection'
      | 'inspectRepository'
      | 'attachRepository'
      | 'forgetRepository'
      | 'lintBranch'
      | 'sweep'
      | 'repoTree'
    >,
    @Inject(REPO_ACTIONS) actions: Pick<RepoActions, 'run' | 'sweep'>,
    @Inject(REPO_CI)
    ci: Pick<RepoCi, 'tick' | 'poll' | 'fetchLog' | 'syncDeployActions' | 'refresh'>,
    @Inject(REPO_HOOKS) hooks: Pick<RepoHooks, 'create' | 'remove' | 'tick'>,
  ) {
    super(GIT_QUEUE)
    this.#jobs = jobs
    this.#actions = actions
    this.#ci = ci
    this.#hooks = hooks
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case gitJobNames.connectionSync: {
        const data = parseJobPayload(gitConnectionSyncPayloadSchema, job)
        return this.#jobs.syncConnection(data.connectionId)
      }
      case gitJobNames.repoInspect: {
        const data = parseJobPayload(gitRepoInspectPayloadSchema, job)
        return this.#jobs.inspectRepository(data.connectionId, data.providerRepoId)
      }
      case gitJobNames.repoAttach: {
        const data = parseJobPayload(gitRepoAttachPayloadSchema, job)
        return this.#jobs.attachRepository(data.projectRepositoryId)
      }
      // The mirror of a repository that was detached or whose project was purged (ПР20).
      case gitJobNames.repoForget: {
        const data = parseJobPayload(gitRepoForgetPayloadSchema, job)
        return this.#jobs.forgetRepository(data.projectRepositoryId)
      }
      // A press of the client on a card of a repository (docs/plan/84-projects.md, ПР13, ПР15).
      case gitJobNames.action: {
        const data = parseJobPayload(gitActionPayloadSchema, job)
        return this.#actions.run(data.actionId)
      }
      // The diff of the build settings of a chat's branch and its CI Lint (ПР16, slice 84.20).
      case gitJobNames.ciLint: {
        const data = parseJobPayload(gitCiLintPayloadSchema, job)
        return this.#jobs.lintBranch(data.taskId, data.headSha)
      }
      // The poll of builds and merge requests (ПР17; slice 84.21): the tick also ends the presses
      // a core left behind; with a repository — the look of its page.
      case gitJobNames.poll: {
        const data = parseJobPayload(gitPollPayloadSchema, { name: job.name, data: job.data ?? {} })
        if (data.projectRepositoryId !== undefined) {
          await this.#ci.poll(data.projectRepositoryId)
          return
        }
        // Each part of the tick goes whatever another did (ревью C13).
        for (const [part, run] of [
          ['actions', () => this.#actions.sweep()],
          ['ci', () => this.#ci.tick()],
          ['repositories', () => this.#jobs.sweep()],
          // Hooks to make, delivery ids past their week (slice 84.26).
          ['hooks', () => this.#hooks.tick()],
        ] as const)
          await run().catch((error: unknown) => this.warn(`git.poll ${part}`, error))
        return
      }
      case gitJobNames.log: {
        const data = parseJobPayload(gitLogPayloadSchema, job)
        return this.#ci.fetchLog(data.projectRepositoryId, data.jobId)
      }
      case gitJobNames.deployActions: {
        const data = parseJobPayload(gitDeployActionsPayloadSchema, job)
        return this.#ci.syncDeployActions(data.projectRepositoryId)
      }
      // A hint of a webhook (ПР17; slice 84.26): the repository is read again from the provider.
      case gitJobNames.refresh: {
        const data = parseJobPayload(gitRefreshPayloadSchema, job)
        await this.#ci.refresh(data)
        return
      }
      case gitJobNames.hookCreate: {
        const data = parseJobPayload(gitHookCreatePayloadSchema, job)
        return this.#hooks.create(data.projectRepositoryId)
      }
      case gitJobNames.hookRemove: {
        const data = parseJobPayload(gitHookRemovePayloadSchema, job)
        return this.#hooks.remove(data)
      }
      // The paths of the main branch for `@` (ПР24; slice 84.26).
      case gitJobNames.repoTree: {
        const data = parseJobPayload(gitRepoTreePayloadSchema, job)
        return this.#jobs.repoTree(data.projectRepositoryId, data.sha)
      }
      default:
        this.unknownJob(job)
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.warn(
      `Git job ${job?.name ?? '?'} (job ${job?.id ?? '?'}) failed: ${errorMessage(err)}`,
    )
  }
}
