import { Registry } from '@prometheus-io/client'
import { TELEGRAM_DELIVER_JOB, TELEGRAM_POLL_JOB, TELEGRAM_SEND_JOB } from '@repo/domain'
import type { Job } from 'bullmq'
import { describe, expect, it, vi } from 'vitest'

import { TelegramPollProcessor, TelegramProcessor } from './telegram.processor.ts'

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
