import {
  AGENT_TURN_CANCEL_JOB,
  AGENT_TURN_JOB,
  CHAT_NOTIFY_JOB,
  QUEUE_DRAIN_JOB,
} from '@repo/domain'
import { UnrecoverableError, type Job } from 'bullmq'
import { describe, expect, it, vi } from 'vitest'

import { AGENT_TURN_LOCK_MS, TurnsProcessor } from './turns.processor.ts'

const TASK = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a60'
const job = (name: string, data: unknown) => ({ name, data }) as Job

function processor() {
  const passes = { run: vi.fn(async () => {}), cancel: vi.fn(async () => {}) }
  const queue = { run: vi.fn(async () => 'moved' as const) }
  const notify = { run: vi.fn(async () => 'sent' as const) }
  const artifactNotify = { run: vi.fn(async () => {}) }
  const chatDiagram = { run: vi.fn(async () => {}) }
  return {
    passes,
    queue,
    notify,
    artifactNotify,
    chatDiagram,
    processor: new TurnsProcessor(passes, queue, notify, artifactNotify, chatDiagram),
  }
}

describe('TurnsProcessor', () => {
  it('draws a diagram of an answer in the chat by the job kept one release (docs/plan/91, Д5)', async () => {
    const { chatDiagram, processor: worker } = processor()
    const data = { taskId: TASK, row: '42', index: 0 }
    await worker.process(job('chat.diagram', data))
    expect(chatDiagram.run).toHaveBeenCalledWith(data)
  })

  it('draws no text of a diagram: that is the queue diagram-draws (docs/plan/113, СД3)', async () => {
    const { processor: worker } = processor()
    await expect(
      worker.process(
        job('diagram.draw', { workspaceId: TASK, engine: 'mermaid', source: 'flowchart LR' }),
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError)
  })

  it('tells a reader of an artifact by its job (docs/plan/88, Ар54)', async () => {
    const { artifactNotify, processor: worker } = processor()
    const data = {
      artifactId: TASK,
      userId: '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a61',
      kind: 'artifact_comment' as const,
      actorUserId: null,
    }
    await worker.process(job('artifact.notify', data))
    expect(artifactNotify.run).toHaveBeenCalledWith(data)
  })

  it('tells the client of a chat that waits by its job (docs/plan/75, ВВ6)', async () => {
    const { notify, processor: worker } = processor()
    const job_ = { taskId: TASK, kind: 'answered' as const, attempt: 1, turnNo: 1 }
    await worker.process(job(CHAT_NOTIFY_JOB, job_))
    expect(notify.run).toHaveBeenCalledWith(job_)
  })

  it('drains the queue of a chat by its job (docs/plan/75, ВВ2)', async () => {
    const { queue, processor: worker } = processor()
    await worker.process(job(QUEUE_DRAIN_JOB, { taskId: TASK, attempt: 2, turnNo: 3 }))
    expect(queue.run).toHaveBeenCalledWith({ taskId: TASK, attempt: 2, turnNo: 3 })
  })

  it('runs a pass and a cancel by the name of the job', async () => {
    const { passes, processor: worker } = processor()

    await worker.process(job(AGENT_TURN_JOB, { taskId: TASK, attempt: 1, requestEventId: '7' }))
    await worker.process(job(AGENT_TURN_CANCEL_JOB, { taskId: TASK, requestEventId: '8' }))

    expect(passes.run).toHaveBeenCalledWith({ taskId: TASK, attempt: 1, requestEventId: '7' })
    expect(passes.cancel).toHaveBeenCalledWith({ taskId: TASK, requestEventId: '8' })
  })

  it('never takes a job of a repository: projects are gone (docs/plan/83-remove-projects.md)', async () => {
    const { processor: worker } = processor()
    const EDIT = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a61'
    for (const [name, data] of [
      ['candidate.rebase', { taskId: TASK, requestEventId: '9' }],
      ['candidate.rewind', { taskId: TASK, requestEventId: '10' }],
      ['candidate.edit', { taskId: TASK, editId: EDIT }],
    ] as const)
      await expect(worker.process(job(name, data))).rejects.toBeInstanceOf(UnrecoverableError)
  })

  it('never retries a payload that fails its schema or a job it does not know', async () => {
    const { passes, processor: worker } = processor()

    await expect(
      worker.process(job(AGENT_TURN_JOB, { taskId: TASK, attempt: 0, requestEventId: '7' })),
    ).rejects.toBeInstanceOf(UnrecoverableError)
    await expect(
      worker.process(
        job(AGENT_TURN_JOB, { taskId: TASK, attempt: 1, requestEventId: '7', text: 'слова' }),
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError)
    await expect(worker.process(job('turn.unknown', {}))).rejects.toBeInstanceOf(UnrecoverableError)
    expect(passes.run).not.toHaveBeenCalled()
  })

  it('keeps a lock BullMQ renews while the worker lives, whatever the length of the pass', () => {
    // A pass has no time limit (plan 70, ВР8): the lock is not sized after one.
    expect(AGENT_TURN_LOCK_MS).toBe(5 * 60_000)
  })

  it('observes how long the job of a pass waited for a worker, from the end of its delay', async () => {
    const passes = { run: vi.fn(async () => {}), cancel: vi.fn(async () => {}) }
    const metrics = { queueWaited: vi.fn() }
    const none = { run: vi.fn() }
    const worker = new TurnsProcessor(passes, none, none, none, none, metrics)
    const now = Date.now()
    await worker.process({
      name: AGENT_TURN_JOB,
      data: { taskId: TASK, attempt: 1, requestEventId: '7' },
      timestamp: now - 65_000,
      delay: 60_000,
    } as unknown as Job)
    expect(passes.run).toHaveBeenCalledOnce()
    const [waited] = metrics.queueWaited.mock.calls[0]!
    expect(waited).toBeGreaterThanOrEqual(5)
    expect(waited).toBeLessThan(10)
    // Another job of the queue is no pass: nothing observed.
    await worker.process(job(QUEUE_DRAIN_JOB, { taskId: TASK, attempt: 2, turnNo: 3 }))
    expect(metrics.queueWaited).toHaveBeenCalledOnce()
  })
})
