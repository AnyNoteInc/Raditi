import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PeriodicPass } from './periodic-pass.ts'

describe('PeriodicPass', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('runs at once and then every interval, one pass at a time', async () => {
    let release: () => void = () => {}
    const pass = vi.fn(() => new Promise<void>((resolve) => (release = resolve)))
    const periodic = new PeriodicPass(pass, { everyMs: 1_000 })
    periodic.start()
    periodic.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(pass).toHaveBeenCalledTimes(1)
    // The pass is still going: the ticks join it.
    await vi.advanceTimersByTimeAsync(3_000)
    expect(pass).toHaveBeenCalledTimes(1)
    release()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(pass).toHaveBeenCalledTimes(2)
  })

  it('waits for the first interval when not immediately', async () => {
    const pass = vi.fn(async () => {})
    new PeriodicPass(pass, { everyMs: 1_000, immediately: false }).start()
    await vi.advanceTimersByTimeAsync(999)
    expect(pass).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(pass).toHaveBeenCalledTimes(1)
  })

  it('stops the timer, hands the pass still going and runs nothing after', async () => {
    let release: () => void = () => {}
    let done = false
    const pass = vi.fn(() =>
      new Promise<void>((resolve) => (release = resolve)).then(() => {
        done = true
      }),
    )
    const periodic = new PeriodicPass(pass, { everyMs: 1_000 })
    periodic.start()
    await vi.advanceTimersByTimeAsync(0)
    const stopping = periodic.stop()
    expect(periodic.stopped).toBe(true)
    release()
    await stopping
    expect(done).toBe(true)
    await periodic.run()
    periodic.start()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(pass).toHaveBeenCalledTimes(1)
  })

  it('starts the pass in the call and joins it on the next one', async () => {
    const pass = vi.fn(() => new Promise<void>(() => {}))
    const periodic = new PeriodicPass(pass, { everyMs: 1_000 })
    const first = periodic.run()
    expect(pass).toHaveBeenCalledTimes(1)
    expect(periodic.run()).toBe(first)
  })

  it('rejects a pass that throws at once', async () => {
    const periodic = new PeriodicPass(
      () => {
        throw new Error('at once')
      },
      { everyMs: 1_000 },
    )
    await expect(periodic.run()).rejects.toThrow('at once')
  })

  it('passes a rejection to the caller and runs again next time', async () => {
    const pass = vi.fn().mockRejectedValueOnce(new Error('away')).mockResolvedValue(undefined)
    const periodic = new PeriodicPass(pass, { everyMs: 1_000 })
    await expect(periodic.run()).rejects.toThrow('away')
    await expect(periodic.run()).resolves.toBeUndefined()
    expect(pass).toHaveBeenCalledTimes(2)
  })
})
