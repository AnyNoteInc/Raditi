import { describe, expect, it } from 'vitest'

import { FrameGovernor, percentile75 } from './governor.ts'

const target = 1000 / 30

function feed(governor: FrameGovernor, interval: number, count = 60) {
  const steps = []
  for (let index = 0; index < count; index += 1) {
    const step = governor.record(interval, target)
    if (step) steps.push(step)
  }
  return steps
}

describe('FrameGovernor', () => {
  it('takes the 75th percentile by nearest rank', () => {
    expect(percentile75([1, 2, 3, 4])).toBe(3)
    expect(percentile75([10])).toBe(10)
    expect(percentile75([5, 1, 9, 7, 3, 2, 8, 4])).toBe(7)
  })

  it('stays quiet while frames keep pace', () => {
    const governor = new FrameGovernor()
    expect(feed(governor, target, 600)).toEqual([])
    expect(governor.fired).toBe(0)
  })

  it('steps down in order: resolution, frame rate, still frame — once per slow window', () => {
    const governor = new FrameGovernor()
    expect(feed(governor, target * 2, 59)).toEqual([])
    expect(feed(governor, target * 2, 1)).toEqual(['scale'])
    expect(feed(governor, target * 2)).toEqual(['fps'])
    expect(feed(governor, target * 2)).toEqual(['static'])
    expect(feed(governor, target * 2)).toEqual([])
    expect(governor.fired).toBe(3)
  })

  it('ignores a slow quarter at exactly 1.5 × the target and a few hitches', () => {
    const governor = new FrameGovernor()
    expect(feed(governor, target * 1.5)).toEqual([])
    const hitches = [...Array(14).fill(200), ...Array(46).fill(target)]
    expect(hitches.map((interval) => governor.record(interval, target)).filter(Boolean)).toEqual([])
  })

  it('forgets a partial window on reset and ignores nonsense', () => {
    const governor = new FrameGovernor()
    feed(governor, target * 3, 59)
    governor.reset()
    expect(feed(governor, target * 3, 1)).toEqual([])
    expect(governor.record(Number.NaN, target)).toBeNull()
    expect(governor.record(-5, target)).toBeNull()
  })
})
