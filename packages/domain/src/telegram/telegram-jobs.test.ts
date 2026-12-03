import { describe, expect, it } from 'vitest'

import { queueNames } from '../ports/job-queue.ts'
import {
  TELEGRAM_DIAGRAM_JOB,
  TELEGRAM_DIAGRAM_QUEUE,
  telegramDeliverDedupeKey,
  telegramDeliverJobSchema,
  telegramDiagramJobId,
  telegramDiagramJobSchema,
} from './telegram-jobs.ts'

const TASK = '019a8f00-0000-7000-8000-000000000001'

describe('the delivery of the rows of a chat to Telegram (docs/plan/80-telegram.md)', () => {
  it('keys a pass by its turn, and a row told alone by the row (docs/plan/82, Зп35)', () => {
    const pass = { taskId: TASK, kind: 'answered' as const, attempt: 1, turnNo: 2 }
    expect(telegramDeliverDedupeKey(pass)).toBe(`telegram.deliver:${TASK}:1:2:answered`)
    expect(telegramDeliverDedupeKey({ ...pass, eventId: '31' })).toBe(
      `telegram.deliver:${TASK}:event:31`,
    )
  })

  it('takes the id of a row as the database keeps it, never anything else', () => {
    const pass = { taskId: TASK, kind: 'answered', attempt: 1, turnNo: 2 }
    expect(
      telegramDeliverJobSchema.safeParse({ ...pass, eventId: '9007199254740993' }).success,
    ).toBe(true)
    for (const eventId of ['0', '-1', '1.5', '', 'x', '1'.repeat(20)])
      expect(telegramDeliverJobSchema.safeParse({ ...pass, eventId }).success, eventId).toBe(false)
  })
})

// The picture of a diagram after the text (docs/plan/113-document-diagrams.md, СД15).
describe('the pictures of the diagrams of a row in Telegram', () => {
  const job = { taskId: TASK, row: '31', index: 1, of: 2 }

  it('carries the row and the order only, and keys one job per diagram', () => {
    expect(telegramDiagramJobSchema.parse(job)).toEqual(job)
    expect(telegramDiagramJobId(job)).toBe(`telegram.diagram:${TASK}:31:1`)
    expect(TELEGRAM_DIAGRAM_JOB).toBe('telegram.diagram')
  })

  it('runs on a queue of its own, and carries when the chain of the row started', () => {
    expect(TELEGRAM_DIAGRAM_QUEUE).toBe('telegram-diagrams')
    expect(queueNames).toContain(TELEGRAM_DIAGRAM_QUEUE)
    const since = { ...job, since: 1_796_000_000_000 }
    expect(telegramDiagramJobSchema.parse(since)).toEqual(since)
    // The same diagram of the row whenever its chain started: one job, never a second picture.
    expect(telegramDiagramJobId(since)).toBe(telegramDiagramJobId(job))
  })

  it('refuses a text, a row that is no id, and an order past the diagrams of the row', () => {
    for (const wrong of [
      { ...job, source: 'flowchart LR' },
      { ...job, row: '0' },
      { ...job, row: 'x' },
      { ...job, index: 2 },
      { ...job, index: -1 },
      { ...job, of: 0 },
      { ...job, of: 51 },
      { ...job, index: 50, of: 50 },
      { ...job, taskId: 't1' },
      { ...job, since: 0 },
      { ...job, since: 1.5 },
      { ...job, since: '1796000000000' },
    ])
      expect(telegramDiagramJobSchema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false)
  })
})
