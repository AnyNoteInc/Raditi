import { OnWorkerEvent, Processor } from '@nestjs/bullmq'
import { Inject } from '@nestjs/common'
import { DIAGRAM_DRAW_JOB, DIAGRAM_DRAW_QUEUE, diagramDrawJobSchema } from '@repo/domain'
import { diagramLimits } from '@repo/domain/artifacts'
import type { Job } from 'bullmq'

import { CoreWorkerHost, parseJobPayload } from '../queue/worker-host.ts'
import { DiagramRenders } from './diagram-renders.ts'

/**
 * Works the queue `diagram-draws` (docs/plan/113-document-diagrams.md, СД3, СД4): a text of a
 * diagram the server read after checking its reader, drawn in the render pool and kept. As many
 * jobs at once as core draws (`diagramLimits.drawsAtOnce`): the rest wait in Redis, not in a worker
 * of `agent-turns`, whose spare workers are kept for a cancel and a notice (plan 70, ВР16). A failed
 * draw fails its job; the next look in another window asks again. Logs carry the job id only, never
 * the text.
 */
@Processor(DIAGRAM_DRAW_QUEUE, { concurrency: diagramLimits.drawsAtOnce })
export class DiagramDrawProcessor extends CoreWorkerHost {
  constructor(@Inject(DiagramRenders) private readonly diagrams: Pick<DiagramRenders, 'keep'>) {
    super(DIAGRAM_DRAW_QUEUE)
  }

  async process(job: Job): Promise<void> {
    if (job.name !== DIAGRAM_DRAW_JOB) this.unknownJob(job)
    await this.diagrams.keep(parseJobPayload(diagramDrawJobSchema, job))
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.warn(`${DIAGRAM_DRAW_JOB} job ${job?.id ?? '?'} failed`, err)
  }
}
