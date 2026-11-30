import { describe, expect, it } from 'vitest'

import { WebHostFailures } from './host-failures.ts'

describe('failed pages of a turn by host (plan 101, С8)', () => {
  it('counts failures of each host within its own turn', () => {
    const failures = new WebHostFailures()
    expect(failures.fail('t:1', 'a.test')).toBe(1)
    expect(failures.fail('t:1', 'a.test')).toBe(2)
    expect(failures.fail('t:1', 'b.test')).toBe(1)
    expect(failures.fail('t:2', 'a.test')).toBe(1)
    expect(failures.count('t:1', 'a.test')).toBe(2)
    expect(failures.count('t:3', 'a.test')).toBe(0)
  })

  it('counts a blocked page the browser still shows once, and again after a navigation', () => {
    const failures = new WebHostFailures()
    expect(failures.failShown('t:1', 'a.test')).toBe(1)
    expect(failures.failShown('t:1', 'a.test')).toBe(1)
    failures.navigated('t:1')
    expect(failures.failShown('t:1', 'a.test')).toBe(2)
  })

  it('forgets an idle turn, the oldest turns beyond the bound and hosts beyond theirs', () => {
    const clock = { now: 0 }
    const failures = new WebHostFailures({
      ttlMs: 1000,
      maxTurns: 2,
      maxHostsPerTurn: 2,
      now: () => clock.now,
    })
    failures.fail('t:1', 'a.test')
    clock.now = 2000
    failures.fail('t:2', 'a.test')
    expect(failures.count('t:1', 'a.test')).toBe(0)
    failures.fail('t:3', 'a.test')
    failures.fail('t:4', 'a.test')
    expect(failures.count('t:2', 'a.test')).toBe(0)
    expect(failures.count('t:4', 'a.test')).toBe(1)
    failures.fail('t:4', 'b.test')
    expect(failures.fail('t:4', 'c.test')).toBe(0)
    expect(failures.count('t:4', 'c.test')).toBe(0)
  })
})
