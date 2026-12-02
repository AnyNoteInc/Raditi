import { Registry } from '@prometheus-io/client'
import {
  inRolledBackTransaction,
  writeModelCall,
  writeModelPool,
  writeModelPrice,
} from '@repo/billing/testing'
import { createPrismaClient, PostgresSiteLeaseStore, type PrismaClient } from '@repo/db'
import type { SiteLeaseGrant, TurnEvidence } from '@repo/domain'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { sampleDriverId } from '../testing/ids.ts'

import {
  auditCallsOf,
  isBadCall,
  isResearchCall,
  turnAuditMetrics,
  turnAuditOf,
  TurnAudits,
  type AuditToolCall,
  type AuditUsage,
} from './turn-audit.ts'
import { TaskEventTurnJournal } from './turn-journal.ts'
import { postmortemArgs, postmortemText, readPostmortemFacts } from './turn-postmortem.ts'

const usage: AuditUsage = {
  steps: 41,
  maxContext: 213_543,
  outputTokens: 53_641,
  reasoningTokens: 37_112,
  costRub: '226.7400000000',
}
const call = (tool: string, ok = true, extra: Partial<AuditToolCall> = {}): AuditToolCall => ({
  tool,
  ok,
  fetched: false,
  ...extra,
})
const fetch = (ok: boolean, code?: string) =>
  call('webfetch', ok, { fetched: true, ...(code ? { code } : {}) })

describe('turnAuditOf', () => {
  it('sums up an empty turn', () => {
    expect(
      turnAuditOf({
        turn: 1,
        outcome: 'completed',
        usage: { ...usage, steps: 0, maxContext: 0, costRub: null },
        calls: [],
      }),
    ).toMatchObject({
      v: 1,
      steps: 0,
      maxContext: 0,
      costRub: null,
      toolCalls: 0,
      badCalls: 0,
      longestBadRun: 0,
      researchCalls: 0,
      researchFailed: 0,
      researchFailedShare: null,
      codes: {},
    })
  })

  it('counts soft codes and platform refusals as bad calls, a plain ok as good', () => {
    expect(isBadCall(call('read'))).toBe(false)
    expect(isBadCall(call('read', false))).toBe(true)
    expect(isBadCall(fetch(true, 'captcha'))).toBe(true)
    expect(isBadCall(fetch(true, 'empty'))).toBe(true)
    expect(isBadCall(call('search_web', true, { code: 'SEARCH_TURN_LIMIT' }))).toBe(true)
  })

  it('takes platform research tools and fetched pages as research, nothing else', () => {
    expect(isResearchCall(call('search_web'))).toBe(true)
    expect(isResearchCall(call('web_open'))).toBe(true)
    expect(isResearchCall(call('web_observe'))).toBe(true)
    expect(isResearchCall(call('read_page'))).toBe(true)
    expect(isResearchCall(fetch(true))).toBe(true)
    expect(isResearchCall(call('web_click'))).toBe(false)
    expect(isResearchCall(call('artifact_edit'))).toBe(false)
    // A CLI name alone is not enough: core knows the driver's fetch by its host only.
    expect(isResearchCall(call('webfetch'))).toBe(false)
  })

  it('finds the longest run of bad calls in the order they finished', () => {
    const calls = [
      fetch(false, 'http_404'),
      fetch(true),
      fetch(false, 'http_429'),
      fetch(true, 'captcha'),
      call('bash', false),
      call('search_web', true, { code: 'SEARCH_TURN_LIMIT' }),
      call('artifact_edit'),
      call('artifact_layout', false),
    ]
    const audit = turnAuditOf({ turn: 2, outcome: 'failed', usage, calls })
    expect(audit).toMatchObject({
      turn: 2,
      outcome: 'failed',
      steps: 41,
      maxContext: 213_543,
      costRub: '226.7400000000',
      toolCalls: 8,
      badCalls: 6,
      longestBadRun: 4,
      researchCalls: 5,
      researchFailed: 4,
      researchFailedShare: 0.8,
      codes: { http_404: 1, http_429: 1, captcha: 1, SEARCH_TURN_LIMIT: 1 },
    })
  })

  it('rounds the share to four digits', () => {
    const calls = [fetch(false), fetch(true), fetch(true)]
    expect(turnAuditOf({ turn: 1, outcome: 'completed', usage, calls }).researchFailedShare).toBe(
      0.3333,
    )
  })

  it('refuses a cost that is not Decimal text', () => {
    expect(() =>
      turnAuditOf({
        turn: 1,
        outcome: 'completed',
        usage: { ...usage, costRub: '1e3' },
        calls: [],
      }),
    ).toThrow()
  })
})

describe('auditCallsOf', () => {
  it('keeps the checked fields and leaves broken rows out', () => {
    expect(
      auditCallsOf([
        { tool: 'webfetch', ok: false, code: 'http_403', fetched: true },
        { tool: 'read', ok: true, code: null, fetched: false },
        { tool: 'read', ok: 'yes', fetched: false },
        { tool: 'x', ok: true, code: 'not a code', fetched: false },
        null,
      ]),
    ).toEqual([
      { tool: 'webfetch', ok: false, code: 'http_403', fetched: true },
      { tool: 'read', ok: true, fetched: false },
    ])
  })
})

const target = {
  taskId: '00000000-0000-4000-8000-000000000003',
  turnId: '00000000-0000-4000-8000-000000000009',
  turn: 1,
  outcome: 'completed' as const,
}

describe('TurnAudits', () => {
  const db = (inserted: Array<{ id: bigint }>) =>
    vi
      .fn()
      .mockResolvedValueOnce([
        {
          steps: 3,
          max_context: 40_000,
          output_tokens: 900,
          reasoning_tokens: 400,
          cost_rub: '1.5000000000',
        },
      ])
      .mockResolvedValueOnce([
        { call: { tool: 'webfetch', ok: false, code: 'timeout', fetched: true } },
        { call: { tool: 'search_web', ok: true, code: null, fetched: false } },
      ])
      .mockResolvedValueOnce(inserted)

  it('writes a client-invisible turn.audit and observes the histograms once', async () => {
    const $queryRaw = db([{ id: 1n }])
    const registry = new Registry()
    const audits = new TurnAudits({ $queryRaw }, { metrics: turnAuditMetrics(registry) })
    await expect(audits.write(target)).resolves.toBe(true)
    const insert = $queryRaw.mock.calls[2]!
    const sql = (insert[0] as readonly string[]).join('?')
    expect(sql).toContain("'turn.audit'")
    expect(sql).toMatch(/false\s+WHERE NOT EXISTS/)
    const payload = JSON.parse(insert.find((v) => typeof v === 'string' && v.startsWith('{')))
    expect(payload).toMatchObject({
      steps: 3,
      maxContext: 40_000,
      researchCalls: 2,
      researchFailed: 1,
      longestBadRun: 1,
      codes: { timeout: 1 },
    })
    const text = await registry.metrics()
    expect(text).toContain('raditi_turn_model_steps_count{outcome="completed"} 1')
    expect(text).toContain('raditi_turn_research_failed_ratio_count{outcome="completed"} 1')
    // The tool calls by a closed list of tools and their result.
    expect(text).toContain('raditi_tool_calls_total{tool="webfetch",ok="false"} 1')
    expect(text).toContain('raditi_tool_calls_total{tool="search_web",ok="true"} 1')
    expect(text).not.toMatch(/task_id|turn_id/)
  })

  it('counts a tool the list does not know as other', async () => {
    const registry = new Registry()
    turnAuditMetrics(registry).observe(
      {
        v: 1,
        turn: 1,
        outcome: 'failed',
        steps: 0,
        maxContext: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        costRub: null,
        toolCalls: 1,
        badCalls: 0,
        longestBadRun: 0,
        researchCalls: 0,
        researchFailed: 0,
        researchFailedShare: null,
        codes: {},
      },
      [{ tool: 'skill_of_a_client_9f3d2b8e', ok: true, fetched: false }],
    )
    const text = await registry.metrics()
    expect(text).toContain('raditi_tool_calls_total{tool="other",ok="true"} 1')
    expect(text).not.toContain('9f3d2b8e')
  })

  it('observes nothing when the turn has an audit already', async () => {
    const registry = new Registry()
    const audits = new TurnAudits({ $queryRaw: db([]) }, { metrics: turnAuditMetrics(registry) })
    await expect(audits.write(target)).resolves.toBe(false)
    expect(await registry.metrics()).not.toContain('raditi_turn_model_steps_count')
    expect(await registry.metrics()).not.toMatch(/raditi_tool_calls_total\{/)
  })

  it('logs a failure by the name of its error and never throws', async () => {
    const warn = vi.fn()
    const $queryRaw = vi.fn().mockRejectedValue(new TypeError('relation secret_value'))
    new TurnAudits({ $queryRaw }, { logger: { warn }, delayMs: 0 }).schedule(target)
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('turn_audit failed error=TypeError'))
  })
})

describe('the journal schedules the audit', () => {
  const evidence = (phase: TurnEvidence['phase']): TurnEvidence => ({
    fence: {
      siteId: target.taskId,
      taskId: target.taskId,
      operation: 'turn',
      epoch: 1,
    },
    sessionId: 'synthetic',
    turn: 1,
    sequence: 1,
    phase,
  })

  it('after an ending entry, without waiting for it', async () => {
    const schedule = vi.fn()
    const $queryRaw = vi.fn().mockResolvedValue([{ id: 1n, turn_id: target.turnId }])
    const journal = new TaskEventTurnJournal({ $queryRaw }, { schedule })
    await journal.record(evidence('completed'))
    await journal.record(evidence('failed'))
    await journal.record(evidence('output'))
    await journal.record(evidence('checkpointed'))
    expect(schedule.mock.calls).toEqual([[target], [{ ...target, outcome: 'failed' }]])
  })

  it('not for a turn without its row', async () => {
    const schedule = vi.fn()
    const $queryRaw = vi.fn().mockResolvedValue([{ id: 1n, turn_id: null }])
    await new TaskEventTurnJournal({ $queryRaw }, { schedule }).record(evidence('completed'))
    expect(schedule).not.toHaveBeenCalled()
  })
})

const databaseUrl = process.env.DATABASE_URL
describe.skipIf(!databaseUrl)('turn audit and post-mortem in the database', () => {
  let db: PrismaClient
  const workspaces: string[] = []
  beforeAll(() => {
    db = createPrismaClient({ databaseUrl: databaseUrl ?? '', log: [] })
  })
  afterEach(async () => {
    for (const workspaceId of workspaces.splice(0)) {
      const chats = await db.task.findMany({ where: { workspaceId }, select: { id: true } })
      await db.siteLease.deleteMany({ where: { siteId: { in: chats.map(({ id }) => id) } } })
      await db.task.deleteMany({ where: { workspaceId } })
      await db.workspace.delete({ where: { id: workspaceId } })
    }
  })
  afterAll(async () => {
    await db.$disconnect()
  })

  it('writes one turn.audit from the journal, drafts and hosts left out, and reads it back', async () => {
    const ws = await db.workspace.create({ data: { name: 'Synthetic turn audit verification' } })
    workspaces.push(ws.id)
    const task = await db.task.create({ data: { workspaceId: ws.id } })
    const image = `registry.invalid/raditi/${sampleDriverId}@sha256:${'a'.repeat(64)}`
    await db.agentDriver.upsert({
      where: { id: sampleDriverId },
      update: {},
      create: { id: sampleDriverId, image, capabilities: {}, enabled: true },
    })
    const turn = await db.taskTurn.create({
      data: { taskId: task.id, turnNo: 1, status: 'running', driverId: sampleDriverId, image },
    })
    const fence = (await new PostgresSiteLeaseStore(db).acquire({
      siteId: task.id,
      taskId: task.id,
      operation: 'turn',
      ttlMs: 60_000,
    })) as SiteLeaseGrant
    const schedule = vi.fn()
    const journal = new TaskEventTurnJournal(db, { schedule })
    const base = { fence, sessionId: 'synthetic', turn: 1 }
    await journal.record({
      ...base,
      sequence: 1,
      phase: 'output',
      cursor: { stdout: 10, stderr: 0 },
      events: [
        { type: 'draft', kind: 'reasoning', text: 'thinking' },
        {
          type: 'tool_call',
          tool: 'webfetch',
          ok: false,
          code: 'http_429',
          host: 'ru.wikipedia.org',
        },
        { type: 'tool_call', tool: 'webfetch', ok: true, code: 'captcha', host: 'duckduckgo.com' },
      ],
    })
    await journal.record({
      ...base,
      sequence: 2,
      phase: 'output',
      cursor: { stdout: 20, stderr: 0 },
      events: [
        { type: 'tool_call', tool: 'search_web', ok: true },
        { type: 'message', text: 'Готово' },
      ],
    })
    await journal.record({ ...base, sequence: 3, phase: 'completed' })
    expect(schedule).toHaveBeenCalledWith({
      taskId: task.id,
      turnId: turn.id,
      turn: 1,
      outcome: 'completed',
    })

    const registry = new Registry()
    const audits = new TurnAudits(db, { metrics: turnAuditMetrics(registry) })
    const target = { taskId: task.id, turnId: turn.id, turn: 1, outcome: 'completed' as const }
    await expect(audits.write(target)).resolves.toBe(true)
    await expect(audits.write(target)).resolves.toBe(false)
    const rows = await db.taskEvent.findMany({ where: { turnId: turn.id, type: 'turn.audit' } })
    expect(rows).toHaveLength(1)
    expect(rows[0]!.clientVisible).toBe(false)
    expect(rows[0]!.payload).toMatchObject({
      steps: 0,
      costRub: null,
      toolCalls: 3,
      badCalls: 2,
      longestBadRun: 2,
      researchCalls: 3,
      researchFailed: 2,
      codes: { http_429: 1, captcha: 1 },
    })
    expect(JSON.stringify(rows[0]!.payload)).not.toContain('wikipedia')

    const facts = await readPostmortemFacts(db, task.id)
    expect(
      JSON.stringify(facts.events, (_k, v: unknown) => (typeof v === 'bigint' ? 0 : v)),
    ).not.toContain('thinking')
    const text = postmortemText(facts, postmortemArgs([task.id])!).join('\n')
    expect(text).toContain('tool    webfetch ok=false code=http_429 host=ru.wikipedia.org')
    expect(text).toContain('phase   completed')
    expect(text).toContain('message (6 зн.)')
    expect(text).toContain('turn.audit: записан')
  })

  it('sums the usage of the keys of the turn, which the gateway writes with no turn_id', async () => {
    const ws = await db.workspace.create({ data: { name: 'Synthetic turn audit usage' } })
    workspaces.push(ws.id)
    const task = await db.task.create({ data: { workspaceId: ws.id } })
    const audit = await inRolledBackTransaction(db, async (tx) => {
      const pool = await writeModelPool(tx)
      const occurredAt = new Date('2026-11-30T11:26:30.000Z')
      const price = await writeModelPrice(tx, pool, {
        effectiveFrom: new Date('2026-11-01T00:00:00.000Z'),
      })
      const image = 'registry.invalid/billing-verification@sha256:0'
      const turns = await Promise.all(
        [1, 2].map((turnNo) =>
          tx.taskTurn.create({
            data: { taskId: task.id, turnNo, status: 'completed', driverId: pool.driverId, image },
          }),
        ),
      )
      // Two calls of turn 1 and one of turn 2, as production writes them: no turn_id.
      for (const [turnNo, seconds, costRub] of [
        [1, 0, '1.5000000000'],
        [1, 5, '2.2500000000'],
        [2, 60, '9.0000000000'],
      ] as const)
        await writeModelCall(tx, {
          taskId: task.id,
          pool,
          priceId: price.id,
          turnNo,
          costRub,
          occurredAt: new Date(occurredAt.getTime() + seconds * 1_000),
        })
      const target = {
        taskId: task.id,
        turnId: turns[0]!.id,
        turn: 1,
        outcome: 'completed' as const,
      }
      await expect(new TurnAudits(tx, { metrics: null }).write(target)).resolves.toBe(true)
      const [row] = await tx.taskEvent.findMany({
        where: { turnId: turns[0]!.id, type: 'turn.audit' },
      })
      const facts = await readPostmortemFacts(tx, task.id)
      return { payload: row!.payload, usage: facts.usage, turns: turns.map(({ id }) => id) }
    })
    expect(audit.payload).toMatchObject({
      steps: 2,
      maxContext: 1_000,
      outputTokens: 100,
      costRub: '3.7500000000',
    })
    // The post-mortem puts each row under its turn.
    expect(audit.usage.map((row) => row.turnId)).toEqual([
      audit.turns[0],
      audit.turns[0],
      audit.turns[1],
    ])
  })
})
