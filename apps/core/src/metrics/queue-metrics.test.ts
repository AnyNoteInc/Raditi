import { Registry } from '@prometheus-io/client'
import { queueNames, type QueueName } from '@repo/domain'
import { describe, expect, it, vi } from 'vitest'

import { QueueMetrics, queueJobStates, type CountedQueue } from './queue-metrics.ts'

const NOW = 1_800_000_000_000

function queue(
  counts: Record<string, number>,
  oldest: { timestamp: number; delay?: number } | null,
  paused = false,
): CountedQueue {
  return {
    getJobCounts: vi.fn(async () => counts),
    isPaused: vi.fn(async () => paused),
    getJobs: vi.fn(async () => (oldest ? [oldest] : [])),
  } as unknown as CountedQueue
}

describe('QueueMetrics', () => {
  it('reports every state of every queue and the oldest waiting job, labels from closed lists', async () => {
    const queues = new Map<QueueName, CountedQueue>(
      queueNames.map((name) => [name, queue({}, null)]),
    )
    queues.set(
      'agent-turns',
      queue(
        { waiting: 3, active: 2, delayed: 1, failed: 4, prioritized: 5 },
        { timestamp: NOW - 30_000 },
      ),
    )
    // A job that waited out its delay waits from the end of it; a paused queue holds its waiting.
    queues.set('telegram', queue({ waiting: 2 }, { timestamp: NOW - 70_000, delay: 60_000 }, true))
    const metrics = new QueueMetrics(queues, () => NOW)
    const registry = new Registry()
    metrics.register(registry)
    expect(await registry.metrics()).not.toMatch(/raditi_queue_jobs\{/)
    await metrics.refresh()
    const text = await registry.metrics()
    for (const name of queueNames)
      for (const state of queueJobStates)
        expect(text).toContain(`raditi_queue_jobs{queue="${name}",state="${state}"}`)
    expect(text).toContain('raditi_queue_jobs{queue="agent-turns",state="waiting"} 3')
    expect(text).toContain('raditi_queue_jobs{queue="agent-turns",state="prioritized"} 5')
    expect(text).toContain('raditi_queue_jobs{queue="agent-turns",state="paused"} 0')
    expect(text).toContain('raditi_queue_jobs{queue="telegram",state="paused"} 2')
    expect(text).toContain('raditi_queue_oldest_waiting_seconds{queue="agent-turns"} 30')
    expect(text).toContain('raditi_queue_oldest_waiting_seconds{queue="telegram"} 10')
    expect(text).toContain('raditi_queue_oldest_waiting_seconds{queue="billing"} 0')
    const labels = [...text.matchAll(/queue="([^"]+)"/g)].map((match) => match[1])
    expect(new Set(labels)).toEqual(new Set(queueNames))
  })

  it('keeps the last count when Redis fails', async () => {
    const good = queue({ waiting: 1 }, null)
    const queues = new Map<QueueName, CountedQueue>([['billing', good]])
    const metrics = new QueueMetrics(queues, () => NOW)
    const registry = new Registry()
    metrics.register(registry)
    await metrics.refresh()
    vi.mocked(good.getJobCounts).mockRejectedValueOnce(new Error('Redis away'))
    await expect(metrics.refresh()).rejects.toThrow('Redis away')
    expect(await registry.metrics()).toContain(
      'raditi_queue_jobs{queue="billing",state="waiting"} 1',
    )
  })
})
