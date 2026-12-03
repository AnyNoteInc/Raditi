import { Logger } from '@nestjs/common'
import { Registry } from '@prometheus-io/client'
import {
  TELEGRAM_DELIVER_JOB,
  TELEGRAM_DIAGRAM_JOB,
  TELEGRAM_POLL_JOB,
  TELEGRAM_SEND_JOB,
} from '@repo/domain'
import { UnrecoverableError, type Job } from 'bullmq'
import { describe, expect, it, vi } from 'vitest'

import {
  TELEGRAM_DIAGRAM_WAIT_MS,
  TelegramDiagramPending,
  type TelegramJobs,
} from './telegram-jobs.ts'
import {
  TELEGRAM_DIAGRAMS_PER_SECOND,
  TELEGRAM_MESSAGES_PER_SECOND,
  TelegramDiagramProcessor,
  TelegramPollProcessor,
  TelegramProcessor,
} from './telegram.processor.ts'

const TASK = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a60'
const job = (name: string, data: unknown = {}) => ({ name, data, id: 'job-1' }) as unknown as Job

describe('TelegramProcessor', () => {
  it('counts every try of a message of the bot, and a delivery with nothing to send not at all', async () => {
    const registry = new Registry()
    const jobs = {
      send: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('proxy away')),
      deliver: vi.fn().mockResolvedValueOnce('sent').mockResolvedValueOnce('skipped'),
      topic: vi.fn(),
      progress: vi.fn(),
      forget: vi.fn(),
      diagram: vi.fn(),
    }
    const processor = new TelegramProcessor(jobs, registry)
    const send = { chatId: '4242', text: 'Агент ответил' }
    await processor.process(job(TELEGRAM_SEND_JOB, send))
    await expect(processor.process(job(TELEGRAM_SEND_JOB, send))).rejects.toThrow('proxy away')
    const deliver = { taskId: TASK, kind: 'answered', attempt: 1, turnNo: 1 }
    await processor.process(job(TELEGRAM_DELIVER_JOB, deliver))
    await processor.process(job(TELEGRAM_DELIVER_JOB, deliver))
    expect(jobs.deliver).toHaveBeenCalledTimes(2)
    const text = await registry.metrics()
    expect(text).toContain('raditi_notifications_total{channel="telegram",result="ok"} 2')
    expect(text).toContain('raditi_notifications_total{channel="telegram",result="error"} 1')
    expect(text).not.toMatch(/4242|0199b2f4/)
  })
})

// The picture of a diagram after the text (docs/plan/113-document-diagrams.md, СД15).
describe('TelegramDiagramProcessor', () => {
  const started = Date.now()
  const data = { taskId: TASK, row: '7', index: 0, of: 2, since: started }
  const attempt = (
    attemptsMade: number,
    attempts = 10,
    fields: { data?: unknown; timestamp?: number } = {},
  ) =>
    ({
      name: TELEGRAM_DIAGRAM_JOB,
      data,
      id: 'job-2',
      attemptsMade,
      opts: { attempts },
      timestamp: started,
      ...fields,
    }) as unknown as Job

  // BullMQ's own keys of @Processor (`PROCESSOR_METADATA`, `WORKER_METADATA` of @nestjs/bullmq).
  const queueOf = (target: object) =>
    Reflect.getMetadata('bullmq:processor_metadata', target) as { name: string }
  const workerOf = (target: object) =>
    Reflect.getMetadata('bullmq:worker_metadata', target) as {
      concurrency: number
      limiter: { max: number; duration: number }
    }

  it('works a queue of its own, so a PNG drawn and uploaded never holds up a message', () => {
    expect(queueOf(TelegramDiagramProcessor).name).toBe('telegram-diagrams')
    expect(queueOf(TelegramProcessor).name).toBe('telegram')
    expect(workerOf(TelegramDiagramProcessor)).toEqual({
      concurrency: 1,
      limiter: { max: TELEGRAM_DIAGRAMS_PER_SECOND, duration: 1_000 },
    })
    expect(workerOf(TelegramProcessor)).toEqual({
      concurrency: 1,
      limiter: { max: TELEGRAM_MESSAGES_PER_SECOND, duration: 1_000 },
    })
    // The two queues together stay below the 30 messages a second Telegram takes from a bot.
    expect(TELEGRAM_MESSAGES_PER_SECOND + TELEGRAM_DIAGRAMS_PER_SECOND).toBeLessThanOrEqual(25)
  })

  it('tells the job its last try: of the queue, or the last a picture is waited for', async () => {
    const diagram = vi.fn<TelegramJobs['diagram']>(async () => 'photo')
    const processor = new TelegramDiagramProcessor({ diagram })
    await processor.process(attempt(0))
    await processor.process(attempt(4))
    await processor.process(attempt(5))
    await processor.process(attempt(0, 1))
    expect(diagram.mock.calls).toEqual([
      [data, false],
      [data, false],
      [data, true],
      [data, true],
    ])
    await expect(
      processor.process(attempt(0, 10, { data: { ...data, source: 'flowchart LR' } })),
    ).rejects.toBeInstanceOf(UnrecoverableError)
    await expect(
      processor.process({ ...attempt(0), name: 'telegram.send' } as Job),
    ).rejects.toBeInstanceOf(UnrecoverableError)
  })

  it('makes every try the last once the row waited its five minutes, whatever the try of the job', async () => {
    const diagram = vi.fn<TelegramJobs['diagram']>(async () => 'text')
    const processor = new TelegramDiagramProcessor({ diagram })
    // The second diagram of a row whose first one waited out its tries: its first try is the last.
    const late = { ...data, index: 1, since: Date.now() - TELEGRAM_DIAGRAM_WAIT_MS - 1_000 }
    await processor.process(attempt(0, 10, { data: late }))
    const fresh = { ...data, index: 1, since: Date.now() - TELEGRAM_DIAGRAM_WAIT_MS + 60_000 }
    await processor.process(attempt(0, 10, { data: fresh }))
    expect(diagram.mock.calls).toEqual([
      [late, true],
      [fresh, false],
    ])
  })

  it('waits for a job put without `since` from its own start, and hands that on to the chain', async () => {
    const diagram = vi.fn<TelegramJobs['diagram']>(async () => 'photo')
    const processor = new TelegramDiagramProcessor({ diagram })
    const { since: _since, ...old } = data
    const queued = Date.now() - TELEGRAM_DIAGRAM_WAIT_MS - 1_000
    await processor.process(attempt(0, 10, { data: old, timestamp: queued }))
    expect(diagram.mock.calls).toEqual([[{ ...old, since: queued }, true]])
  })

  it('counts a picture or a text sent as a message, and a wait for the picture as none', async () => {
    const registry = new Registry()
    const diagram = vi
      .fn<TelegramJobs['diagram']>()
      .mockRejectedValueOnce(new TelegramDiagramPending())
      .mockResolvedValueOnce('photo')
      .mockResolvedValueOnce('text')
      .mockResolvedValueOnce('skipped')
      .mockRejectedValueOnce(new Error('proxy away'))
    const processor = new TelegramDiagramProcessor({ diagram }, registry)
    await expect(processor.process(attempt(0))).rejects.toBeInstanceOf(TelegramDiagramPending)
    for (let i = 0; i < 3; i++) await processor.process(attempt(1))
    await expect(processor.process(attempt(1))).rejects.toThrow('proxy away')
    const text = await registry.metrics()
    expect(text).toContain('raditi_notifications_total{channel="telegram",result="ok"} 2')
    expect(text).toContain('raditi_notifications_total{channel="telegram",result="error"} 1')
    for (const result of ['pending', 'photo', 'text', 'skipped', 'failed'])
      expect(text).toContain(`raditi_telegram_diagrams_total{result="${result}"} 1`)
    expect(text).not.toMatch(/0199b2f4/)
  })

  it('warns of a failed try, never of a picture not drawn yet', () => {
    const processor = new TelegramDiagramProcessor({ diagram: vi.fn() })
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    processor.onFailed(attempt(2), new TelegramDiagramPending())
    expect(warn).not.toHaveBeenCalled()
    processor.onFailed(attempt(2), new Error('proxy away'))
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]![0])).not.toMatch(/0199b2f4/)
    warn.mockRestore()
  })
})

describe('TelegramPollProcessor', () => {
  it('counts the polls of the bot by result', async () => {
    const registry = new Registry()
    const poll = vi.fn().mockResolvedValueOnce(3).mockRejectedValueOnce(new Error('proxy away'))
    const processor = new TelegramPollProcessor({ poll }, registry)
    await processor.process(job(TELEGRAM_POLL_JOB))
    await expect(processor.process(job(TELEGRAM_POLL_JOB))).rejects.toThrow('proxy away')
    const text = await registry.metrics()
    expect(text).toContain('raditi_telegram_updates_total{result="ok"} 1')
    expect(text).toContain('raditi_telegram_updates_total{result="error"} 1')
  })
})
