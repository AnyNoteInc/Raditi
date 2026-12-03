import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq'
import { Inject, Logger } from '@nestjs/common'
import { DIAGRAM_DRAW_JOB, DIAGRAM_DRAW_QUEUE, diagramDrawJobSchema } from '@repo/domain'
import { diagramLimits } from '@repo/domain/artifacts'
import { throttledLogger } from '@repo/observability'
import { UnrecoverableError, type Job } from 'bullmq'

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
export class DiagramDrawProcessor extends WorkerHost {
  readonly #logger = new Logger(DiagramDrawProcessor.name)
  readonly #warn = throttledLogger((line) => this.#logger.warn(line))

  constructor(@Inject(DiagramRenders) private readonly diagrams: Pick<DiagramRenders, 'keep'>) {
    super()
  }

  async process(job: Job): Promise<void> {
    if (job.name !== DIAGRAM_DRAW_JOB)
      throw new UnrecoverableError(`Unknown ${DIAGRAM_DRAW_QUEUE} job "${job.name}"`)
    const draw = diagramDrawJobSchema.safeParse(job.data)
    if (!draw.success) throw new UnrecoverableError(`Invalid ${DIAGRAM_DRAW_JOB} payload`)
    await this.diagrams.keep(draw.data)
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.#warn(`${DIAGRAM_DRAW_JOB} job ${job?.id ?? '?'} failed`, err)
  }

  @OnWorkerEvent('error')
  onError(err: Error): void {
    this.#warn(`worker ${DIAGRAM_DRAW_QUEUE}`, err)
  }
}
