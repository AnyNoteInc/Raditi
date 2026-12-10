import type { Job, Queue } from 'bullmq'
import { UnrecoverableError } from 'bullmq'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { BullJobScheduler, JOB_SCHEDULER_RETRY_MS, POLL_TICK_OPTIONS } from './job-scheduler.ts'
import { CoreWorkerHost, parseJobPayload } from './worker-host.ts'

class TestScheduler extends BullJobScheduler {
  constructor(queue: Pick<Queue, 'upsertJobScheduler'>, background: boolean) {
    super(queue, background, {
      jobs: [{ id: 'tick.one', everyMs: 5_000, job: { name: 'tick', opts: POLL_TICK_OPTIONS } }],
      notRegistered: 'tick scheduler failed',
      registered: 'tick scheduler ready',
    })
  }
}

class TestWorker extends CoreWorkerHost {
  constructor() {
    super('test-queue')
  }

  async process(job: Job): Promise<unknown> {
    if (job.name === 'known') {
      const payload = parseJobPayload(z.object({ id: z.string().min(1) }), job)
      return { id: payload.id, aborted: this.shutdown.aborted }
    }
    return this.unknownJob(job)
  }
}

describe('BullJobScheduler', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('skips registration when background is false and registers when true', async () => {
    const queue = { upsertJobScheduler: vi.fn().mockResolvedValue(undefined) }
    const off = new TestScheduler(queue, false)
    off.onApplicationBootstrap()
    expect(queue.upsertJobScheduler).not.toHaveBeenCalled()

    const on = new TestScheduler(queue, true)
    expect(await on.register()).toBe(true)
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      'tick.one',
      { every: 5_000 },
      { name: 'tick', opts: POLL_TICK_OPTIONS },
    )
    on.onModuleDestroy()
  })

  it('retries failed registration and cancels pending retries on destroy', async () => {
    vi.useFakeTimers()
    const queue = {
      upsertJobScheduler: vi
        .fn()
        .mockRejectedValueOnce(new Error('redis down'))
        .mockResolvedValueOnce(undefined),
    }
    const scheduler = new TestScheduler(queue, true)
    expect(await scheduler.register()).toBe(false)
    await vi.advanceTimersByTimeAsync(JOB_SCHEDULER_RETRY_MS)
    expect(queue.upsertJobScheduler).toHaveBeenCalledTimes(2)
    scheduler.onModuleDestroy()
    expect(await scheduler.register()).toBe(false)
  })
})

describe('CoreWorkerHost & parseJobPayload', () => {
  it('validates payloads, rejects invalid/unknown jobs as unrecoverable, and aborts on closing', async () => {
    const worker = new TestWorker()

    await expect(worker.process({ name: 'known', data: { id: 'ok' } } as Job)).resolves.toEqual({
      id: 'ok',
      aborted: false,
    })

    await expect(worker.process({ name: 'known', data: { id: '' } } as Job)).rejects.toThrow(
      UnrecoverableError,
    )

    await expect(worker.process({ name: 'mystery', data: {} } as Job)).rejects.toThrow(
      UnrecoverableError,
    )

    worker.onClosing()
    await expect(worker.process({ name: 'known', data: { id: 'ok' } } as Job)).resolves.toEqual({
      id: 'ok',
      aborted: true,
    })
  })
})
