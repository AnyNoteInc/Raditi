import { Registry } from '@prometheus-io/client'
import { DomainError, readFeedRow, type LlmBackend } from '@repo/domain'
import { describe, expect, it, vi } from 'vitest'

import {
  ClaimsAudit,
  claimsAuditMetrics,
  type ClaimsAuditKeys,
  type ClaimsAuditOutcome,
} from './claims-audit.ts'
import { CLAIMS_AUDIT_TOOL } from './audit-request.ts'

// The audit of the claims of a completed turn (docs/plan/101-harness-reliability.md, К3, ОН20)
// with a fake database, fake keys and a fake gateway: one call, a row only when something is
// found, nothing ever thrown.

const taskId = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a60'
const turnId = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a61'
const workspaceId = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a62'
const answerText = 'Выручка выросла вдвое: со 100 до 160 тысяч рублей. Рынок — 29,6 ГВт.'

const backend = {
  id: 'zai-api',
  routes: [{ method: 'POST', path: '/v1/chat/completions' }],
  platformUserAgent: 'raditi-platform/1',
} as unknown as LlmBackend

interface FakeState {
  task?: boolean
  answer?: string | null
  blocks?: { heading: string | null; text: string | null }[]
  calls?: Record<string, unknown>[]
  facts?: unknown
}

function fakeDb(state: FakeState = {}) {
  const created: { taskId: string; turnId: string | null; type: string; payload: unknown }[] = []
  const queries: string[] = []
  const db = {
    $queryRaw: vi.fn((strings: TemplateStringsArray) => {
      const sql = strings.join('?')
      queries.push(sql)
      if (sql.includes('FROM tasks t JOIN task_turns'))
        return Promise.resolve(state.task === false ? [] : [{ workspaceId, turnId }])
      if (sql.includes("type = 'feed.result'"))
        return Promise.resolve(
          state.answer === null ? [] : [{ message: state.answer ?? answerText }],
        )
      if (sql.includes('chat_document_sections')) return Promise.resolve(state.blocks ?? [])
      if (sql.includes("'tool_call'")) return Promise.resolve(state.calls ?? [])
      if (sql.includes("type = 'feed.facts'"))
        return Promise.resolve(state.facts === undefined ? [] : [{ payload: state.facts }])
      throw new Error(`unexpected query: ${sql}`)
    }),
    $transaction: vi.fn(),
    taskEvent: {
      create: vi.fn((input: { data: (typeof created)[number] }) => {
        created.push(input.data)
        return Promise.resolve({ id: 1n })
      }),
    },
  }
  return { db, created, queries }
}

function fakeKeys(issued: boolean | Error = true) {
  const keys = {
    issue: vi.fn(() =>
      issued instanceof Error
        ? Promise.reject(issued)
        : Promise.resolve(
            issued
              ? { keyId: 'key-1', backendId: 'zai-api', secret: 'rk_secret', model: 'glm-4.7' }
              : null,
          ),
    ),
    revoke: vi.fn(() => Promise.resolve()),
  }
  return keys as typeof keys & ClaimsAuditKeys
}

/** The gateway: one streamed answer with the function call. */
function fakeGateway(findings: unknown, init: { status?: number; delayMs?: number } = {}) {
  const bodies: Record<string, unknown>[] = []
  const fetch = vi.fn(async (_url: URL, request: RequestInit) => {
    bodies.push(JSON.parse(String(request.body)) as Record<string, unknown>)
    if (init.delayMs)
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, init.delayMs)
        request.signal?.addEventListener('abort', () => {
          clearTimeout(timer)
          reject(request.signal?.reason as Error)
        })
      })
    if (init.status && init.status !== 200) return new Response('no', { status: init.status })
    const chunk = {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                function: { name: CLAIMS_AUDIT_TOOL, arguments: JSON.stringify({ findings }) },
              },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
    }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    })
  })
  return { fetch: fetch as unknown as typeof globalThis.fetch, bodies, calls: fetch }
}

function audit(
  db: ReturnType<typeof fakeDb>['db'],
  keys: ClaimsAuditKeys,
  gateway: ReturnType<typeof fakeGateway>,
  patch: {
    enabled?: boolean
    callMs?: number
    gatewayOrigin?: string | null
    onOutcome?: (outcome: ClaimsAuditOutcome, told: number) => void
  } = {},
) {
  const logger = { log: vi.fn(), warn: vi.fn() }
  const service = new ClaimsAudit({
    db: db as never,
    enabled: patch.enabled ?? true,
    gatewayOrigin:
      patch.gatewayOrigin === undefined ? 'http://127.0.0.1:8084' : patch.gatewayOrigin,
    backends: [backend],
    fetch: gateway.fetch,
    keys,
    logger,
    ...(patch.callMs ? { callMs: patch.callMs } : {}),
    ...(patch.onOutcome ? { onOutcome: patch.onOutcome } : {}),
  })
  return { service, logger }
}

describe('ClaimsAudit', () => {
  it('tells the quotes found, in a row of feed.facts of the turn, after one call', async () => {
    const { db, created } = fakeDb({
      blocks: [{ heading: 'Итоги', text: '<p>Мощности США — 29,6 ГВт</p>' }],
      calls: [{ tool: 'webfetch', ok: false, code: 'http_429', host: 'ru.wikipedia.org', ms: 800 }],
      facts: { v: 1, layout: null, sources: { unopened: 2, snippet: 0 } },
    })
    const keys = fakeKeys()
    const gateway = fakeGateway([
      { kind: 'unsourced', quote: 'со 100 до 160 тысяч рублей', evidence: 'no source' },
      { kind: 'arithmetic', quote: 'выросла вдвое', evidence: '+60% is not double' },
      { kind: 'scope', quote: '29,6 ГВт', evidence: 'world in the answer, USA in a block' },
      { kind: 'refuted', quote: 'это нигде не написано', evidence: 'not a quote' },
    ])
    const { service } = audit(db, keys, gateway)

    await expect(service.audit(taskId, 3)).resolves.toBe('told')

    expect(gateway.calls).toHaveBeenCalledTimes(1)
    const body = gateway.bodies[0]!
    expect(body).toMatchObject({ model: 'glm-4.7', stream: true, tool_choice: 'auto' })
    const user = (body.messages as { content: string }[])[1]!.content
    expect(user).toContain(answerText)
    expect(user).toContain('Мощности США — 29,6 ГВт')
    expect(user).toContain('webfetch failed code=http_429 host=ru.wikipedia.org 800ms')
    expect(user).toContain('Ссылки, которые агент не открывал: 2.')
    expect(keys.issue).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ workspaceId, taskId, turn: 3, backends: ['zai-api'] }),
    )
    expect(keys.revoke).toHaveBeenCalledWith(db, 'key-1')
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ taskId, turnId, type: 'feed.facts' })
    expect(created[0]!.payload).toEqual({
      v: 1,
      layout: null,
      sources: null,
      claims: [
        { kind: 'arithmetic', quote: 'выросла вдвое' },
        { kind: 'scope', quote: '29,6 ГВт' },
        { kind: 'unsourced', quote: 'со 100 до 160 тысяч рублей' },
      ],
      // The turn it tells of: the feed shows the row in it (plan 102, И4).
      turn: 3,
    })
    // The evidence of the model never reaches the client's row.
    expect(JSON.stringify(created[0]!.payload)).not.toContain('evidence')
    const read = readFeedRow('feed.facts', created[0]!.payload)
    expect(read.type).toBe('feed.facts')
  })

  it('writes nothing when nothing is found or nothing found is a quote', async () => {
    for (const findings of [[], [{ kind: 'refuted', quote: 'выдумка модели', evidence: 'x' }]]) {
      const { db, created } = fakeDb()
      const keys = fakeKeys()
      const { service } = audit(db, keys, fakeGateway(findings))
      await expect(service.audit(taskId, 1)).resolves.toBe('clean')
      expect(created).toHaveLength(0)
      expect(keys.revoke).toHaveBeenCalledTimes(1)
    }
  })

  it('makes no call for a turn without an answer, a chat that is gone, or a turn audited already', async () => {
    for (const [state, issued, outcome] of [
      [{ answer: null }, true, 'skipped'],
      [{ answer: '   ' }, true, 'skipped'],
      [{ task: false }, true, 'skipped'],
      [{}, false, 'audited'],
    ] as const) {
      const { db, created } = fakeDb(state)
      const keys = fakeKeys(issued)
      const gateway = fakeGateway([])
      const { service } = audit(db, keys, gateway)
      await expect(service.audit(taskId, 1)).resolves.toBe(outcome)
      expect(gateway.calls).not.toHaveBeenCalled()
      expect(created).toHaveLength(0)
    }
  })

  it('never throws: a refusal, a timeout, a broken answer, no profile all end quietly', async () => {
    const cases = [
      { gateway: fakeGateway([], { status: 402 }), outcome: 'refused' },
      { gateway: fakeGateway([], { delayMs: 1_000 }), outcome: 'timeout', callMs: 20 },
      { gateway: fakeGateway('not a list'), outcome: 'failed' },
    ] as const
    for (const each of cases) {
      const { db, created } = fakeDb()
      const keys = fakeKeys()
      const { service } = audit(
        db,
        keys,
        each.gateway,
        'callMs' in each ? { callMs: each.callMs } : {},
      )
      await expect(service.audit(taskId, 1)).resolves.toBe(each.outcome)
      expect(created).toHaveLength(0)
      expect(keys.revoke).toHaveBeenCalledWith(db, 'key-1')
    }
    const { db } = fakeDb()
    const keys = fakeKeys(new DomainError('QUICK_EDITS_OFF', 'off', 503))
    const { service, logger } = audit(db, keys, fakeGateway([]))
    await expect(service.audit(taskId, 1)).resolves.toBe('off')
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('reason=QUICK_EDITS_OFF'))
    // A database away is a failure of the audit, never of the turn.
    const broken = fakeDb()
    broken.db.$queryRaw.mockImplementation(() => Promise.reject(new Error('db down')))
    await expect(
      audit(broken.db, fakeKeys(), fakeGateway([])).service.audit(taskId, 1),
    ).resolves.toBe('failed')
  })

  it('does nothing when switched off or without the gateway, and lets a shutdown wait for it', async () => {
    const { db } = fakeDb()
    const keys = fakeKeys()
    const gateway = fakeGateway([])
    audit(db, keys, gateway, { enabled: false }).service.schedule(taskId, 1)
    await expect(
      audit(db, keys, gateway, { gatewayOrigin: null }).service.audit(taskId, 1),
    ).resolves.toBe('off')
    expect(db.$queryRaw).not.toHaveBeenCalled()

    const { service } = audit(db, keys, gateway)
    service.schedule(taskId, 2)
    await service.drain()
    expect(gateway.calls).toHaveBeenCalledTimes(1)
  })

  it('on core shutdown waits for the audit under way, revokes its key and starts no other', async () => {
    const { db } = fakeDb()
    const keys = fakeKeys()
    const gateway = fakeGateway([], { delayMs: 20 })
    const { service } = audit(db, keys, gateway)
    service.schedule(taskId, 1)
    await service.onModuleDestroy()
    expect(gateway.calls).toHaveBeenCalledTimes(1)
    expect(keys.revoke).toHaveBeenCalledWith(db, 'key-1')
    service.schedule(taskId, 2)
    await service.drain()
    expect(gateway.calls).toHaveBeenCalledTimes(1)
  })

  it('counts every audit by outcome and the claims shown, with no id in a label', async () => {
    const registry = new Registry()
    const onOutcome = claimsAuditMetrics(registry)
    const run = (gateway: ReturnType<typeof fakeGateway>, state: FakeState = {}) =>
      audit(fakeDb(state).db, fakeKeys(), gateway, { onOutcome }).service.audit(taskId, 1)
    await run(
      fakeGateway([
        { kind: 'arithmetic', quote: 'выросла вдвое', evidence: 'x' },
        { kind: 'unsourced', quote: 'со 100 до 160 тысяч рублей', evidence: 'y' },
      ]),
    )
    await run(fakeGateway([]))
    await run(fakeGateway('not a list'))
    await run(fakeGateway([]), { answer: null })
    const text = await registry.metrics()
    expect(text).toContain('raditi_claims_audit_total{outcome="told"} 1')
    expect(text).toContain('raditi_claims_audit_total{outcome="clean"} 1')
    expect(text).toContain('raditi_claims_audit_total{outcome="failed"} 1')
    expect(text).toContain('raditi_claims_audit_total{outcome="skipped"} 1')
    expect(text).toContain('raditi_claims_audit_total{outcome="timeout"} 0')
    expect(text).toContain('raditi_claims_audit_claims_total 2')
    expect(text).not.toContain(taskId)
  })

  it('logs ids and counts only, never the texts of the turn', async () => {
    const { db } = fakeDb()
    const { service, logger } = audit(
      db,
      fakeKeys(),
      fakeGateway([{ kind: 'arithmetic', quote: 'выросла вдвое', evidence: 'x' }]),
    )
    await service.audit(taskId, 1)
    const lines = [...logger.log.mock.calls, ...logger.warn.mock.calls].flat().join('\n')
    expect(lines).toContain(`task=${taskId}`)
    expect(lines).toContain('outcome=told told=1')
    expect(lines).not.toContain('вдвое')
    expect(lines).not.toContain('rk_secret')
  })
})
