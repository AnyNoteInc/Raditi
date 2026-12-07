import { OnWorkerEvent, Processor } from '@nestjs/bullmq'
import { Inject } from '@nestjs/common'
import {
  ARTIFACT_EXPORT_JOB,
  ARTIFACT_QUEUE,
  ARTIFACT_THUMBS_JOB,
  artifactExportJobSchema,
  artifactThumbsJobSchema,
} from '@repo/domain/artifacts'
import { UnrecoverableError, type Job } from 'bullmq'

import { CoreWorkerHost, parseJobPayload } from '../queue/worker-host.ts'
import type { ArtifactExports } from './artifact-exports.ts'
import { ARTIFACT_EXPORTS, ARTIFACT_THUMBS } from './artifact-exports.tokens.ts'
import type { ArtifactThumbs } from './artifact-thumbs.ts'

/**
 * Works the queue `artifacts`: `artifact.export` builds one export — the PDF or PPTX of slides, the
 * PNG of a picture — (retried by the queue's backoff; after the last try the row is `failed`). Two
 * at a time in this process. Logs carry the job name and id, never the content.
 */
@Processor(ARTIFACT_QUEUE, { concurrency: 2 })
export class ArtifactExportsProcessor extends CoreWorkerHost {
  constructor(
    @Inject(ARTIFACT_EXPORTS) private readonly exports: Pick<ArtifactExports, 'build' | 'gaveUp'>,
    @Inject(ARTIFACT_THUMBS) private readonly thumbs: Pick<ArtifactThumbs, 'draw'>,
  ) {
    super(ARTIFACT_QUEUE)
  }

  async process(job: Job): Promise<void> {
    if (job.name === ARTIFACT_THUMBS_JOB) {
      await this.thumbs.draw(parseJobPayload(artifactThumbsJobSchema, job).artifactId)
      return
    }
    if (job.name !== ARTIFACT_EXPORT_JOB) this.unknownJob(job)
    await this.exports.build(parseJobPayload(artifactExportJobSchema, job).exportId)
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job | undefined, err: Error): Promise<void> {
    this.logFailedJob('Artifacts', job, err)
    const data = artifactExportJobSchema.safeParse(job?.data)
    const last = job !== undefined && job.attemptsMade >= (job.opts.attempts ?? 1)
    if (data.success && (last || err instanceof UnrecoverableError))
      await this.exports.gaveUp(data.data.exportId)
  }
}
