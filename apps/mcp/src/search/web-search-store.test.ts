import { describe, expect, it, vi } from 'vitest'

import type { McpTurnAccess } from '../access/mcp-access.ts'
import {
  PostgresWebSearchStore,
  WEB_SEARCH_BUSY_STATUS,
  webSearchRefusalStatuses,
} from './web-search-store.ts'

const scope = {
  keyId: '01960000-0000-7000-8000-000000000001',
  taskId: '01960000-0000-7000-8000-000000000002',
  workspaceId: '01960000-0000-7000-8000-000000000003',
  sessionId: 'synthetic',
  turn: 1,
  firstEpoch: 1,
  epoch: 1,
  requirements: { repository: false, browser: false },
} satisfies McpTurnAccess
const limits = { turn: 3, serviceMonth: 5000 }

/**
 * A database that answers the reservation's queries in order: the lock, the admission of the turn,
 * the reserve of credits and the counts.
 */
function fakeDb({
  live = true,
  credits = true,
  usage = { turn: 0, workspaceMonth: 0, serviceMonth: 0 },
  failCreate = false,
  failTransaction = false,
}: {
  live?: boolean
  credits?: boolean
  usage?: { turn: number; workspaceMonth: number; serviceMonth: number }
  failCreate?: boolean
  failTransaction?: boolean
} = {}) {
  const answers: unknown[][] = [[{}], live ? [{}] : [], [{ held: credits, free: false }], [usage]]
  const queries: { sql: string; values: unknown[] }[] = []
  const queryRaw = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    queries.push({ sql: strings.join('?'), values })
    return answers.shift() ?? []
  })
  const created: Record<string, unknown>[] = []
  const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
    if (failCreate && data.status !== undefined) throw new Error('write failed')
    created.push(data)
    return { id: `call-${created.length}` }
  })
  const updateMany = vi.fn(async (_args: unknown) => ({ count: 1 }))
  const webSearchCall = { create, updateMany }
  const db = {
    webSearchCall,
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      if (failTransaction) throw new Error('database is out')
      return fn({ $queryRaw: queryRaw, webSearchCall })
    }),
  }
  return {
    store: new PostgresWebSearchStore(
      db as unknown as ConstructorParameters<typeof PostgresWebSearchStore>[0],
    ),
    created,
    queries,
    updateMany,
  }
}

describe('PostgresWebSearchStore', () => {
  it('reserves a call within the limits and writes no status for it yet', async () => {
    const { store, created } = fakeDb({ usage: { turn: 1, workspaceMonth: 4, serviceMonth: 9 } })
    await expect(store.reserve(scope, limits)).resolves.toEqual({
      reserved: true,
      id: 'call-1',
      usage: { turn: 1, workspaceMonth: 4, serviceMonth: 9 },
    })
    expect(created).toHaveLength(1)
    expect(created[0]).not.toHaveProperty('status')
  })

  it.each([
    ['turn_limit', { live: true, usage: { turn: 3, workspaceMonth: 0, serviceMonth: 0 } }],
    ['service_limit', { live: true, usage: { turn: 0, workspaceMonth: 0, serviceMonth: 5000 } }],
    ['no_credits', { credits: false }],
  ] as const)('writes a refusal by %s as a finished row with no query', async (refusal, db) => {
    const { store, created } = fakeDb(db)
    await expect(store.reserve(scope, limits)).resolves.toMatchObject({
      reserved: false,
      refusal,
    })
    expect(created).toHaveLength(1)
    const row = created[0]!
    expect(row).toMatchObject({
      workspaceId: scope.workspaceId,
      taskId: scope.taskId,
      sessionId: scope.sessionId,
      turnNo: scope.turn,
      firstEpoch: scope.firstEpoch,
      status: webSearchRefusalStatuses[refusal],
      latencyMs: 0,
    })
    expect(row.finishedAt).toBeInstanceOf(Date)
    expect(Object.keys(row).sort()).toEqual(
      [
        'createdAt',
        'finishedAt',
        'firstEpoch',
        'latencyMs',
        'sessionId',
        'status',
        'taskId',
        'turnNo',
        'workspaceId',
      ].sort(),
    )
  })

  it('writes nothing for a turn that is not live or a database that is out', async () => {
    for (const db of [fakeDb({ live: false }), fakeDb({ failTransaction: true })]) {
      await expect(db.store.reserve(scope, limits)).resolves.toEqual({
        reserved: false,
        refusal: 'unavailable',
      })
      expect(db.created).toHaveLength(0)
    }
  })

  it('keeps the refusal when its row cannot be written', async () => {
    const { store } = fakeDb({ failCreate: true, credits: false })
    await expect(store.reserve(scope, limits)).resolves.toEqual({
      reserved: false,
      refusal: 'no_credits',
    })
  })

  it('leaves refusals out of every count', async () => {
    const { store, queries } = fakeDb()
    await store.reserve(scope, limits)
    const counts = queries.at(-1)!
    expect(counts.sql.match(/status IS NULL OR status <> ALL\(\?::text\[\]\)/g)).toHaveLength(3)
    const lists = counts.values.filter(Array.isArray)
    expect(lists).toHaveLength(3)
    for (const list of lists) {
      expect([...list].sort()).toEqual([
        'refused_busy',
        'refused_credits',
        'refused_service',
        'refused_turn',
      ])
    }
  })

  it('turns a reserved call the queue refused into a refusal with no latency', async () => {
    const { store, updateMany } = fakeDb()
    await store.refuseBusy('call-1')
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'call-1', status: null },
      data: { status: WEB_SEARCH_BUSY_STATUS, latencyMs: 0, finishedAt: expect.any(Date) },
    })
  })
})
