import { Registry } from '@prometheus-io/client'
import { taskStatuses } from '@repo/domain'
import { describe, expect, it, vi } from 'vitest'

import { TaskMetrics } from './task-metrics.ts'

const ID = /[0-9a-f]{8}-[0-9a-f]{4}-|task_id|user_id|workspace/

describe('TaskMetrics', () => {
  it('reports every status of spec §7 and the age of the oldest queued task, with no id', async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([
        { status: 'queued', tasks: 2n },
        { status: 'done', tasks: 40n },
        { status: 'something_else', tasks: 7n },
      ])
      .mockResolvedValueOnce([{ age: 12.5 }])
    const metrics = new TaskMetrics({ $queryRaw: queryRaw } as never)
    const registry = new Registry()
    metrics.register(registry)
    // Nothing counted yet: no value is made up.
    expect(await registry.metrics()).not.toMatch(/raditi_tasks\{/)
    await metrics.refresh()
    const text = await registry.metrics()
    for (const status of taskStatuses)
      expect(text).toMatch(new RegExp(`raditi_tasks\\{status="${status}"\\} \\d`))
    expect(text).toContain('raditi_tasks{status="queued"} 2')
    expect(text).toContain('raditi_tasks{status="done"} 40')
    expect(text).toContain('raditi_tasks{status="failed"} 0')
    expect(text).not.toContain('something_else')
    expect(text).toContain('raditi_task_oldest_queued_age_seconds 12.5')
    expect(text).not.toMatch(ID)
  })

  it('keeps the last count when a count fails, and reads 0 when nothing is queued', async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([{ status: 'running', tasks: 1 }])
      .mockResolvedValueOnce([{ age: null }])
      .mockRejectedValueOnce(new Error('database away'))
    const metrics = new TaskMetrics({ $queryRaw: queryRaw } as never)
    const registry = new Registry()
    metrics.register(registry)
    await metrics.refresh()
    await expect(metrics.refresh()).rejects.toThrow('database away')
    const text = await registry.metrics()
    expect(text).toContain('raditi_tasks{status="running"} 1')
    expect(text).toContain('raditi_task_oldest_queued_age_seconds 0')
  })
})
