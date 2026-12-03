import { DIAGRAM_DRAW_JOB, DIAGRAM_DRAW_QUEUE, queueNames } from '@repo/domain'
import { diagramLimits } from '@repo/domain/artifacts'
import { UnrecoverableError, type Job } from 'bullmq'
import { describe, expect, it, vi } from 'vitest'

import { queueJobDefaults } from '../queue/queues.ts'
import { DiagramDrawProcessor } from './diagram-draw.processor.ts'
import { AGENT_TURN_CONCURRENCY } from './turns.processor.ts'

const WORKSPACE = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a60'
const job = (name: string, data: unknown) => ({ name, data, id: '1' }) as Job

/** The options `@Processor` stored on a worker class (the metadata key of @nestjs/bullmq). */
const workerOf = (target: object) =>
  Reflect.getMetadata('bullmq:worker_metadata', target) as Record<string, unknown> | undefined
const queueOf = (target: object) =>
  Reflect.getMetadata('bullmq:processor_metadata', target) as { name: string } | undefined

describe('DiagramDrawProcessor (docs/plan/113-document-diagrams.md, СД3, СД4)', () => {
  it('works a queue of its own, as many jobs at once as core draws', () => {
    expect(queueNames).toContain(DIAGRAM_DRAW_QUEUE)
    expect(queueOf(DiagramDrawProcessor)?.name).toBe('diagram-draws')
    expect(workerOf(DiagramDrawProcessor)).toMatchObject({
      concurrency: diagramLimits.drawsAtOnce,
    })
    // A draw waiting for its place takes no spare worker of the passes (plan 70, ВР16).
    expect(diagramLimits.drawsAtOnce).toBeLessThan(AGENT_TURN_CONCURRENCY)
  })

  it('keeps the text of a failed job a day at most: one try, the next look asks again', () => {
    expect(queueJobDefaults[DIAGRAM_DRAW_QUEUE]).toEqual({
      attempts: 1,
      removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
      removeOnFail: { age: 24 * 60 * 60 },
    })
  })

  it('draws the text of a diagram by its job, and never one that fails its schema', async () => {
    const keep = vi.fn(async () => 'drawn' as const)
    const worker = new DiagramDrawProcessor({ keep })
    const data = { workspaceId: WORKSPACE, engine: 'mermaid', source: 'flowchart LR\n  A --> B' }
    await worker.process(job(DIAGRAM_DRAW_JOB, data))
    expect(keep).toHaveBeenCalledWith(data)
    for (const wrong of [
      { ...data, engine: 'graphviz' },
      { ...data, source: '' },
      { ...data, taskId: WORKSPACE },
    ])
      await expect(worker.process(job(DIAGRAM_DRAW_JOB, wrong))).rejects.toBeInstanceOf(
        UnrecoverableError,
      )
    await expect(worker.process(job('chat.diagram', data))).rejects.toBeInstanceOf(
      UnrecoverableError,
    )
    expect(keep).toHaveBeenCalledOnce()
  })

  it('lets a draw that failed fail its job, for the next window to ask again', async () => {
    const keep = vi.fn(async () => {
      throw new Error('RENDER_BUSY')
    })
    const worker = new DiagramDrawProcessor({ keep })
    await expect(
      worker.process(
        job(DIAGRAM_DRAW_JOB, { workspaceId: WORKSPACE, engine: 'plantuml', source: 'A -> B' }),
      ),
    ).rejects.toThrow('RENDER_BUSY')
  })
})
