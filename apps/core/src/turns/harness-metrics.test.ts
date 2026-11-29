import { describe, expect, it } from 'vitest'

import {
  harnessMetricsArgs,
  harnessMetricsReport,
  metricsTable,
  metricsWindows,
  windowMetrics,
  type MetricsWindow,
  type WindowRows,
} from './harness-metrics.ts'

const now = new Date('2026-12-20T12:00:00.000Z')

function rowsOf(over: Partial<WindowRows> = {}): WindowRows {
  return {
    searchGroups: [],
    toolCodes: [],
    runs: [],
    statuses: [],
    firstStep: {
      turns: 0,
      withTool: 0,
      medSecs: null,
      p90Secs: null,
      medReasoning: null,
      p90Reasoning: null,
    },
    facts: {
      completed: 0,
      factsRows: 0,
      claimsRows: 0,
      layoutRows: 0,
      sourcesRows: 0,
      overclaimTurns: 0,
    },
    claimKinds: [],
    output: { rows: 0, turns: 0, bytes: 0, draftBytes: 0, offloaded: 0 },
    usage: [],
    ...over,
  }
}

const group = (grp: string, turns: number, medRub: string, refusedTurn = 0) => ({
  grp,
  turns,
  medRub,
  p90Rub: medRub,
  totalRub: medRub,
  avgCalls: 10,
  medCalls: 10,
  p90Calls: 20,
  medCtx: 50_000,
  p90Ctx: 90_000,
  searches: 0,
  refusedTurn,
})

const beforeRows = rowsOf({
  searchGroups: [group('no_search', 6, '12.5'), group('at_cap', 4, '226.7412345678', 6)],
  toolCodes: [
    { tool: 'artifact_edit', code: '', calls: 8, failed: 2 },
    { tool: 'artifact_edit', code: 'NOT_FOUND', calls: 2, failed: 0 },
    { tool: 'webfetch', code: 'http_4xx', calls: 6, failed: 6 },
    { tool: 'webfetch', code: '', calls: 2, failed: 0 },
    { tool: 'read_page', code: '', calls: 2, failed: 0 },
  ],
  runs: [
    { longest: 0, turns: 5 },
    { longest: 2, turns: 3 },
    { longest: 6, turns: 1 },
    { longest: 13, turns: 1 },
  ],
  statuses: [
    { status: 'ok', n: 12 },
    { status: 'refused_turn', n: 6 },
  ],
  firstStep: {
    turns: 10,
    withTool: 9,
    medSecs: 40,
    p90Secs: 120,
    medReasoning: 800,
    p90Reasoning: 3000,
  },
  facts: {
    completed: 8,
    factsRows: 4,
    claimsRows: 2,
    layoutRows: 1,
    sourcesRows: 3,
    overclaimTurns: 2,
  },
  claimKinds: [
    { kind: 'unsourced', n: 3 },
    { kind: 'refuted', n: 1 },
  ],
  output: {
    rows: 40,
    turns: 10,
    bytes: 10 * 1024 * 1024,
    draftBytes: 9 * 1024 * 1024,
    offloaded: 1,
  },
  usage: [
    {
      kind: 'chat',
      calls: 100,
      cacheRead: 970,
      inputUncached: 30,
      cacheWrite: 0,
      output: 50,
      rub: '300.1234567890',
    },
    {
      kind: 'claims_audit',
      calls: 7,
      cacheRead: 0,
      inputUncached: 100,
      cacheWrite: 0,
      output: 10,
      rub: '14.0000000000',
    },
  ],
})

const afterRows = rowsOf({
  searchGroups: [
    group('no_search', 6, '11.0'),
    group('under_cap', 3, '40.0'),
    group('at_cap', 1, '150.0', 1),
  ],
  toolCodes: [
    { tool: 'artifact_edit', code: '', calls: 10, failed: 0 },
    { tool: 'read_page', code: 'PAGE_NOT_FOUND', calls: 1, failed: 0 },
    { tool: 'read_page', code: '', calls: 7, failed: 0 },
    { tool: 'webfetch', code: '', calls: 2, failed: 0 },
  ],
  runs: [{ longest: 1, turns: 10 }],
  statuses: [{ status: 'ok', n: 20 }],
  output: { rows: 20, turns: 10, bytes: 1024 * 1024, draftBytes: 0, offloaded: 0 },
  usage: [
    {
      kind: 'chat',
      calls: 80,
      cacheRead: 900,
      inputUncached: 100,
      cacheWrite: 0,
      output: 50,
      rub: '200',
    },
  ],
})

const window = (from: string, to: string, cap: number): MetricsWindow => ({
  from: new Date(from),
  to: new Date(to),
  days: (Date.parse(to) - Date.parse(from)) / 86_400_000,
  cap,
})
const beforeWindow = window('2026-11-17T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 3)
const afterWindow = window('2026-12-01T00:00:00.000Z', '2026-12-15T00:00:00.000Z', 10)

describe('harnessMetricsArgs', () => {
  it('reads the dates, the defaults and the help', () => {
    expect(harnessMetricsArgs(['--help'])).toBeNull()
    const args = harnessMetricsArgs(['--', '--before', '2026-12-01', '--after', '2026-12-02'])!
    expect(args.before.toISOString()).toBe('2026-12-01T00:00:00.000Z')
    expect(args.after.toISOString()).toBe('2026-12-02T00:00:00.000Z')
    expect(args).toMatchObject({ days: 14, capBefore: 3, capAfter: 10, timeout: 120 })
    expect(
      harnessMetricsArgs([
        '--before',
        '2026-12-01T09:00:00+03:00',
        '--after',
        '2026-12-01T09:00:00+03:00',
        '--days',
        '30',
        '--json',
        '-',
      ]),
    ).toMatchObject({ days: 30, json: '-' })
  })

  it('refuses what it cannot read', () => {
    expect(() => harnessMetricsArgs(['--before', '2026-12-01'])).toThrow(/--after/u)
    expect(() => harnessMetricsArgs(['--before', '01.12.2026', '--after', '2026-12-01'])).toThrow()
    expect(() =>
      harnessMetricsArgs(['--before', '2026-12-01', '--after', '2026-12-01', '--days', '91']),
    ).toThrow()
    expect(() => harnessMetricsArgs(['--before', '2026-12-02', '--after', '2026-12-01'])).toThrow(
      /пересекаются/u,
    )
    expect(() => harnessMetricsArgs(['--task', 'x'])).toThrow(/Неизвестный ключ/u)
    expect(() => harnessMetricsArgs(['--before'])).toThrow(/значение/u)
  })
})

describe('metricsWindows', () => {
  it('cuts the window after at now', () => {
    const args = harnessMetricsArgs(['--before', '2026-12-10', '--after', '2026-12-10'])!
    const { before, after } = metricsWindows(args, now)
    expect(before.from.toISOString()).toBe('2026-11-26T00:00:00.000Z')
    expect(before).toMatchObject({ days: 14, cap: 3 })
    expect(after.to.toISOString()).toBe(now.toISOString())
    expect(after.days).toBe(10.5)
    expect(after.cap).toBe(10)
  })

  it('refuses a window after that has not begun', () => {
    const args = harnessMetricsArgs(['--before', '2026-12-25', '--after', '2026-12-25'])!
    expect(() => metricsWindows(args, now)).toThrow(/будущем/u)
  })
})

describe('windowMetrics', () => {
  const m = windowMetrics(beforeWindow, beforeRows)

  it('groups the turns by search and keeps rubles exact', () => {
    expect(m.m1.turns).toBe(10)
    expect(m.m1.groups.at_cap).toMatchObject({ turns: 4, share: 0.4, medRub: '226.74' })
    expect(m.m1.groups.under_cap).toMatchObject({
      turns: 0,
      share: 0,
      medRub: null,
      totalRub: '0.00',
    })
  })

  it('counts a call with a code as bad even when it is ok', () => {
    const edit = m.m2.tools.find((tool) => tool.tool === 'artifact_edit')!
    expect(edit).toMatchObject({ calls: 10, failed: 2, bad: 4, badShare: 0.4 })
    expect(edit.codes).toEqual({ NOT_FOUND: 2 })
    expect(m.m2.calls).toBe(20)
    expect(m.m2.badShare).toBe(10 / 20)
    expect(m.m2.readPageShare).toBe(2 / 10)
  })

  it('tells the dead ends, the searches, the facts, the journal and the cache', () => {
    expect(m.m3.deadEndShare).toBe(0.2)
    expect(m.m3.histogram).toEqual({ '0': 5, '1': 0, '2': 3, '3-4': 0, '5-9': 1, '10+': 1 })
    expect(m.m4).toMatchObject({
      statuses: { ok: 12, refused_turn: 6 },
      refusedTurnPerTurn: 0.6,
      refusedTurnPerSearchTurn: 1.5,
    })
    expect(m.m6).toMatchObject({
      factsRowsPer100: 50,
      claimsRowsPer100: 25,
      overclaimTurnsPer100: 25,
      claimKinds: { unsourced: 3, refuted: 1 },
    })
    expect(m.m7).toMatchObject({ draftShare: 0.9, bytesPerTurn: 1024 * 1024 })
    expect(m.m9).toMatchObject({
      cacheReadShare: 0.97,
      chatRub: '300.12',
      claimsAuditRub: '14.00',
      claimsAuditRubPerDay: '1.00',
    })
  })

  it('has no share of nothing', () => {
    const empty = windowMetrics(afterWindow, rowsOf())
    expect(empty.m1.groups.at_cap.share).toBeNull()
    expect(empty.m2.badShare).toBeNull()
    expect(empty.m3.deadEndShare).toBeNull()
    expect(empty.m6.factsRowsPer100).toBeNull()
    expect(empty.m9.cacheReadShare).toBeNull()
  })
})

describe('the report', () => {
  const report = harnessMetricsReport(
    windowMetrics(beforeWindow, beforeRows),
    windowMetrics(afterWindow, afterRows),
    now,
  )
  const line = (key: string) => report.lines.find((each) => each.key === key)!

  it('gives the changes, rubles as Decimal strings', () => {
    expect(line('m1.at_cap.medRub')).toMatchObject({
      before: '226.74',
      after: '150.00',
      delta: '-76.74',
    })
    expect(line('m1.at_cap.share')).toMatchObject({ before: 0.4, after: 0.1 })
    expect(line('m1.at_cap.share').delta).toBeCloseTo(-0.3)
    expect(line('m3.deadEndShare')).toMatchObject({
      before: 0.2,
      after: 0,
      delta: -0.2,
      deltaPct: -100,
    })
    expect(line('m4.status.refused_turn')).toMatchObject({ before: 6, after: 0 })
    expect(line('m5.medSecs')).toMatchObject({ before: 40, after: null, delta: null })
    expect(line('m9.auditRubPerDay')).toMatchObject({
      before: '1.00',
      after: '0.00',
      delta: '-1.00',
    })
    expect(line('m2.tool.webfetch.badShare')).toMatchObject({ before: 0.75, after: 0 })
  })

  it('prints a table of numbers only', () => {
    const table = metricsTable(report).join('\n')
    expect(table).toContain('до:    2026-11-17T00:00Z — 2026-12-01T00:00Z (14 дн., лимит поиска 3)')
    expect(table).toMatch(/М1 at_cap: медиана ₽\s+226\.74\s+150\.00\s+-76\.74\s+-34%/u)
    expect(table).toMatch(/М3 доля ходов с серией ≥ 5\s+20\.0%\s+0\.0%\s+-20\.0 п\.п\.\s+-100%/u)
    expect(table).toMatch(/М7 turn\.output на ход\s+1\.0 МиБ\s+102\.4 КиБ/u)
    expect(table).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/u)
    expect(JSON.parse(JSON.stringify(report))).toMatchObject({ lines: report.lines })
  })
})
