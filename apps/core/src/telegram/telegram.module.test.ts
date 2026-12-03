import { TELEGRAM_DIAGRAM_JOB } from '@repo/domain'
import { describe, expect, it, vi } from 'vitest'

import { queueDiagramOf } from './telegram.module.ts'

const TASK = '019a8f00-0000-7000-8000-000000000001'

// The pictures of diagrams apart from the messages (docs/plan/113-document-diagrams.md, СД15).
describe('queueDiagramOf', () => {
  it('puts the picture of a diagram in the queue telegram-diagrams, one job per diagram of the row', async () => {
    const enqueue = vi.fn(async () => {})
    const job = { taskId: TASK, row: '7', index: 1, of: 2, since: 1_796_000_000_000 }
    await queueDiagramOf({ enqueue })(job)
    expect(enqueue).toHaveBeenCalledWith('telegram-diagrams', TELEGRAM_DIAGRAM_JOB, job, {
      jobId: `telegram.diagram:${TASK}:7:1`,
    })
  })
})
