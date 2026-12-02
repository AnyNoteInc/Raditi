import { fileURLToPath } from 'node:url'

import { sandboxEgressResults } from '@repo/domain'
import { describe, expect, it, vi } from 'vitest'

import { GatewayEgressTally, parseEgressCounts } from './egress-tally.ts'

const counts = (value: Record<string, number>) => JSON.stringify(value)

describe('the egress counts of a gateway', () => {
  it('reads only the closed list: a result off it adds to other, a bad value is no reading', () => {
    expect(parseEgressCounts(counts({ ok: 2, 'example.com:443': 3, other: 1 }))).toMatchObject({
      ok: 2,
      other: 4,
    })
    expect(Object.keys(parseEgressCounts('{}')!).sort()).toEqual([...sandboxEgressResults].sort())
    for (const bad of [
      'not json',
      '[]',
      'null',
      counts({ ok: -1 }),
      counts({ ok: 1.5 }),
      JSON.stringify({ ok: '1' }),
      JSON.stringify({ ok: Number.MAX_SAFE_INTEGER + 2 }),
      `{"ok":1,"pad":"${'x'.repeat(5000)}"}`,
    ])
      expect(parseEgressCounts(bad)).toBeNull()
  })

  it('adds only what grew since the last reading of each gateway', () => {
    const tally = new GatewayEgressTally()
    tally.started('a')
    tally.started('b')
    tally.observe('a', counts({ ok: 3, forbidden_host: 1 }))
    tally.observe('a', counts({ ok: 3, forbidden_host: 1 }))
    tally.observe('b', counts({ ok: 2 }))
    expect(tally.totals()).toMatchObject({ ok: 5, forbidden_host: 1 })
    // A late reading older than the last one adds nothing and does not lower the base.
    tally.observe('a', counts({ ok: 1, forbidden_host: 1 }))
    tally.observe('a', counts({ ok: 4, forbidden_host: 1 }))
    expect(tally.totals()).toMatchObject({ ok: 6, forbidden_host: 1 })
    // An unreadable reading changes nothing.
    tally.observe('a', 'garbage')
    expect(tally.totals()).toMatchObject({ ok: 6 })
  })

  it('counts a gateway it found running only from its first reading on', () => {
    const tally = new GatewayEgressTally()
    tally.adopted('a')
    tally.observe('a', counts({ ok: 100 }))
    expect(tally.totals().ok).toBe(0)
    tally.observe('a', counts({ ok: 103 }))
    expect(tally.totals().ok).toBe(3)
    // Adopted again (another validate): its base stays.
    tally.adopted('a')
    tally.observe('a', counts({ ok: 103 }))
    expect(tally.totals().ok).toBe(3)
  })

  it('never counts a gateway that ended again, nor one it does not track', () => {
    const tally = new GatewayEgressTally()
    tally.started('a')
    tally.observe('a', counts({ ok: 2 }))
    tally.ended('a')
    // A read that began before the removal and ends after it.
    tally.observe('a', counts({ ok: 7 }))
    tally.started('a')
    tally.adopted('a')
    tally.observe('a', counts({ ok: 9 }))
    tally.observe('unknown', counts({ ok: 9 }))
    expect(tally.totals().ok).toBe(2)
    expect(tally.tracked()).toEqual([])
  })

  it('refreshes through its reader and keeps its totals when the reader fails', async () => {
    const tally = new GatewayEgressTally()
    await tally.refresh()
    const reader = vi.fn(async () => {
      throw new Error('docker down')
    })
    tally.attach(reader)
    await expect(tally.refresh()).resolves.toBeUndefined()
    expect(reader).toHaveBeenCalledOnce()
  })
})

// The gateway is a file of the sandbox VM that imports nothing of the platform: its list of
// egress results is written by hand. This holds it to the closed list of the runner protocol.
describe('the egress results of the gateway', () => {
  it('are the closed list of the runner protocol', async () => {
    const gatewayFile = fileURLToPath(
      new URL('../../../../infra/sandbox/gateway.mjs', import.meta.url),
    )
    const gateway = (await import(gatewayFile)) as { egressResults: readonly string[] }
    expect([...gateway.egressResults].sort()).toEqual([...sandboxEgressResults].sort())
  })
})
