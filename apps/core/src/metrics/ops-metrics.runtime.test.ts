import { afterEach, describe, expect, it, vi } from 'vitest'

import { OpsMetricsRuntime } from './ops-metrics.runtime.ts'

afterEach(() => vi.useRealTimers())

describe('OpsMetricsRuntime', () => {
  it('counts every source at the start and every tick, a failed one not keeping the others', async () => {
    vi.useFakeTimers()
    const failing = { name: 'queues', refresh: vi.fn(async () => Promise.reject(new Error('x'))) }
    const tasks = { name: 'tasks', refresh: vi.fn(async () => {}) }
    const runtime = new OpsMetricsRuntime([failing, tasks], true, 1_000)
    runtime.onApplicationBootstrap()
    await vi.advanceTimersByTimeAsync(0)
    expect(tasks.refresh).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(tasks.refresh).toHaveBeenCalledTimes(2)
    expect(failing.refresh).toHaveBeenCalledTimes(2)
    await runtime.onModuleDestroy()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(tasks.refresh).toHaveBeenCalledTimes(2)
  })

  it('counts nothing outside the process of the workers', async () => {
    vi.useFakeTimers()
    const tasks = { name: 'tasks', refresh: vi.fn(async () => {}) }
    const runtime = new OpsMetricsRuntime([tasks], false, 1_000)
    runtime.onApplicationBootstrap()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(tasks.refresh).not.toHaveBeenCalled()
    await runtime.onModuleDestroy()
  })

  it('joins a pass that runs instead of starting a second one', async () => {
    let finish = () => {}
    const slow = {
      name: 'tasks',
      refresh: vi.fn(() => new Promise<void>((resolve) => (finish = resolve))),
    }
    const runtime = new OpsMetricsRuntime([slow], true)
    const first = runtime.refresh()
    const second = runtime.refresh()
    finish()
    await Promise.all([first, second])
    expect(slow.refresh).toHaveBeenCalledTimes(1)
  })
})
