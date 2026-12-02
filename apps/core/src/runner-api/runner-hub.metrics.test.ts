import { randomUUID } from 'node:crypto'

import { Registry } from '@prometheus-io/client'
import {
  runnerReportSchema,
  type RunnerPollStats,
  type TurnAssignment,
  type TurnPlan,
} from '@repo/domain'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { sandboxMetrics } from '../metrics/sandbox-metrics.ts'
import { sampleDriverId } from '../testing/ids.ts'
import { MemoryTurnAssignments } from '../testing/turn-assignments.ts'
import { RunnerHub, type RunnerCommandBody } from './runner-hub.ts'

const hubs: RunnerHub[] = []
afterEach(() => {
  for (const hub of hubs.splice(0)) hub.close()
  vi.useRealTimers()
})

type Inventory = Parameters<RunnerHub['poll']>[1]['inventory']

function fixture() {
  const registry = new Registry()
  const assignments = new MemoryTurnAssignments()
  const hub = new RunnerHub({
    assignments,
    leases: { assert: vi.fn(async () => true) },
    logger: { warn: vi.fn() },
    metrics: sandboxMetrics(registry),
  })
  hubs.push(hub)
  const session = randomUUID()
  const poll = (
    inventory: Inventory = [],
    signal = AbortSignal.timeout(100),
    stats?: RunnerPollStats,
    runnerSession = session,
  ) =>
    hub.poll(
      'sandbox-1',
      { runnerSession, capacity: 4, inventory, active: [], ...(stats ? { stats } : {}) },
      signal,
    )
  const report = (assignmentId: string, body: Record<string, unknown>) =>
    hub.report(
      'sandbox-1',
      runnerReportSchema.parse({ runnerSession: session, assignmentId, epoch: 1, ...body }),
    )
  /** A turn of `turn` in its session, its prepare sent, and the command a poll handed out. */
  const prepare = async ({
    turn = 1,
    replyMs = 60_000,
    signal = new AbortController().signal,
    inventory = [] as Inventory,
  } = {}) => {
    const opened = (await assignments.open({
      fence: { siteId: randomUUID(), taskId: randomUUID(), operation: 'turn', epoch: 1 },
      sessionId: 'session-a',
      turn,
      executor: 'runner',
      plan: {} as TurnPlan,
      remainingMs: 60_000,
    }))!
    const reserved = hub.reserve(opened.id, new AbortController().signal)
    await poll(inventory)
    const runner = await reserved
    await hub.claim(opened.id, runner)
    const live = hub.attach({
      id: opened.id,
      fence: opened.fence,
      runner,
      credentials: ['synthetic-llm-secret'],
      remainingMs: 60_000,
    })
    const answer = hub.send(live, prepareBody(opened), { answers: ['prepared'], replyMs, signal })
    answer.catch(() => {})
    const [command] = (await poll(inventory)).commands
    return { turn: opened, answer, commandId: command!.commandId }
  }
  /** The samples of `name`: a metric, or a series of a histogram such as `…_count`. */
  const values = async (name: string) =>
    (await registry.getMetricsAsJSON()).flatMap((metric) =>
      (metric.values as { value: number; labels: Record<string, unknown>; metricName?: string }[])
        .filter((value) => (value.metricName ?? metric.name) === name)
        .map(({ value, labels }) => ({ value, labels })),
    )
  const counted = async (name: string, labels: Record<string, string>) =>
    (await values(name)).find((value) =>
      Object.entries(labels).every(([key, label]) => value.labels[key] === label),
    )?.value ?? 0
  return { registry, hub, poll, report, prepare, values, counted, session }
}

function prepareBody({ fence, sessionId, turn }: TurnAssignment): RunnerCommandBody {
  return {
    type: 'prepare',
    sandbox: {
      image: `registry.invalid/raditi/${sampleDriverId}@sha256:${'a'.repeat(64)}`,
      labels: {
        workspaceId: 'ws1',
        siteId: fence.siteId,
        taskId: fence.taskId,
        sessionId,
        turn,
        leaseEpoch: fence.epoch,
      },
      runtime: 'runc',
      resources: { cpu: 1, memoryMiB: 256, pids: 64 },
      user: { uid: 10001, gid: 10001 },
      env: {},
      secrets: [],
      network: { mode: 'none' },
      hardTimeoutMs: 60_000,
    },
    remainingMs: 60_000,
    driverId: sampleDriverId,
    prepared: { files: [], env: {}, secrets: [] },
    argv: ['opencode', 'run', '--format', 'json'],
    credentials: ['synthetic-llm-secret'],
  }
}

/** A container of an earlier turn of the session, as the runner's poll lists it. */
function listed(containerId: string, turn: TurnAssignment, earlierTurn: number): Inventory {
  return [
    {
      containerId,
      ageMs: 1_000,
      labels: {
        workspaceId: 'ws1',
        siteId: turn.fence.siteId,
        taskId: turn.fence.taskId,
        sessionId: turn.sessionId,
        turn: earlierTurn,
        leaseEpoch: 1,
      },
    },
  ]
}

describe('RunnerHub metrics: the runners', () => {
  it('shows no runner and no heartbeat before the first poll', async () => {
    const f = fixture()
    expect(await f.values('raditi_runners_connected')).toEqual([{ value: 0, labels: {} }])
    // 0: the alert on a silent runner fires for a core no runner ever polled.
    expect(await f.values('raditi_runner_last_seen_timestamp_seconds')).toEqual([
      { value: 0, labels: {} },
    ])
    expect(f.hub.presence()).toEqual({
      connected: 0,
      lastSeenAt: null,
      warm: { idle: 0, limit: 0 },
    })
  })

  it('counts a polling runner and its latest poll, and a held poll as seen now', async () => {
    const f = fixture()
    const before = Date.now() / 1000
    await f.poll()
    const [connected] = await f.values('raditi_runners_connected')
    expect(connected).toMatchObject({ value: 1, labels: {} })
    const [seen] = await f.values('raditi_runner_last_seen_timestamp_seconds')
    expect(seen!.labels).toEqual({})
    expect(seen!.value).toBeGreaterThanOrEqual(before)

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 60_000)
    const held = new AbortController()
    const polling = f.poll([], held.signal)
    expect(f.hub.presence().lastSeenAt).toBe(Date.now())
    held.abort()
    await polling
  })
})

describe('RunnerHub metrics: the start of a turn container', () => {
  it('times the start and the workspace, and counts a new container as a warm miss', async () => {
    const f = fixture()
    const { turn, answer, commandId } = await f.prepare()
    await f.report(turn.id, { type: 'created', commandId, containerId: 'container-b' })
    await f.report(turn.id, { type: 'prepared', commandId, containerId: 'container-b' })
    await answer
    expect(await f.counted('raditi_sandbox_start_seconds_count', { result: 'ok' })).toBe(1)
    expect(await f.counted('raditi_sandbox_start_seconds_count', { result: 'error' })).toBe(0)
    for (const phase of ['sandbox_start', 'workspace'])
      expect(await f.counted('raditi_turn_prepare_seconds_count', { phase })).toBe(1)
    expect(await f.counted('raditi_sandbox_warm_total', { result: 'miss' })).toBe(1)
    expect(await f.counted('raditi_sandbox_warm_total', { result: 'hit' })).toBe(0)
  })

  it('counts a hit for the container an earlier turn of the session left', async () => {
    const f = fixture()
    const { turn, answer, commandId } = await f.prepare({ turn: 2 })
    // The runner's polls listed the container under turn 1 before it took the prepare.
    await f.poll(listed('container-warm', turn, 1))
    await f.report(turn.id, { type: 'created', commandId, containerId: 'container-warm' })
    await f.report(turn.id, { type: 'prepared', commandId, containerId: 'container-warm' })
    await answer
    expect(await f.counted('raditi_sandbox_warm_total', { result: 'hit' })).toBe(1)
    expect(await f.counted('raditi_sandbox_warm_total', { result: 'miss' })).toBe(0)
  })

  it('counts a prepare the runner refused as a failed start and a refused call', async () => {
    const f = fixture()
    const { turn, answer, commandId } = await f.prepare()
    await f.report(turn.id, { type: 'failed', commandId, code: 'SANDBOX_COMMAND_FAILED' })
    await expect(answer).rejects.toMatchObject({ code: 'SANDBOX_COMMAND_FAILED' })
    expect(await f.counted('raditi_sandbox_start_seconds_count', { result: 'error' })).toBe(1)
    expect(await f.counted('raditi_sandbox_exec_errors_total', { reason: 'refused' })).toBe(1)
    expect(
      await f.counted('raditi_snapshot_errors_total', { op: 'restore', reason: 'other' }),
    ).toBe(0)
  })

  it('counts a restore that failed on the runner as a snapshot error', async () => {
    const f = fixture()
    const { turn, answer, commandId } = await f.prepare()
    await f.report(turn.id, { type: 'created', commandId, containerId: 'container-b' })
    await f.report(turn.id, { type: 'failed', commandId, code: 'SNAPSHOT_LOAD_FAILED' })
    await expect(answer).rejects.toMatchObject({ code: 'SNAPSHOT_LOAD_FAILED' })
    expect(
      await f.counted('raditi_snapshot_errors_total', { op: 'restore', reason: 'other' }),
    ).toBe(1)
    // The container was there: its start succeeded.
    expect(await f.counted('raditi_sandbox_start_seconds_count', { result: 'error' })).toBe(0)
  })
})

describe('RunnerHub metrics: the steps of a prepare the runner timed', () => {
  it('observes the bundle, the restore and the files a newer runner reports', async () => {
    const f = fixture()
    const { turn, answer, commandId } = await f.prepare()
    await f.report(turn.id, { type: 'created', commandId, containerId: 'container-b' })
    await f.report(turn.id, {
      type: 'prepared',
      commandId,
      containerId: 'container-b',
      timings: { bundleMs: 1500, restoreMs: 250, filesMs: 40 },
    })
    // A replay of the same report observes nothing more.
    await f.report(turn.id, {
      type: 'prepared',
      commandId,
      containerId: 'container-b',
      timings: { bundleMs: 1500, restoreMs: 250, filesMs: 40 },
    })
    await answer
    for (const phase of ['workspace', 'bundle_import', 'snapshot_restore', 'files'])
      expect(await f.counted('raditi_turn_prepare_seconds_count', { phase })).toBe(1)
    expect(await f.counted('raditi_turn_prepare_seconds_sum', { phase: 'bundle_import' })).toBe(1.5)
  })

  it('observes only the steps a turn had, and none of an older runner', async () => {
    const f = fixture()
    const first = await f.prepare()
    await f.report(first.turn.id, {
      type: 'created',
      commandId: first.commandId,
      containerId: 'container-b',
    })
    await f.report(first.turn.id, {
      type: 'prepared',
      commandId: first.commandId,
      containerId: 'container-b',
      timings: { filesMs: 10 },
    })
    await first.answer
    const old = await f.prepare()
    await f.report(old.turn.id, { type: 'created', commandId: old.commandId, containerId: 'c-c' })
    await f.report(old.turn.id, { type: 'prepared', commandId: old.commandId, containerId: 'c-c' })
    await old.answer
    expect(await f.counted('raditi_turn_prepare_seconds_count', { phase: 'workspace' })).toBe(2)
    expect(await f.counted('raditi_turn_prepare_seconds_count', { phase: 'files' })).toBe(1)
    for (const phase of ['bundle_import', 'snapshot_restore'])
      expect(await f.counted('raditi_turn_prepare_seconds_count', { phase })).toBe(0)
  })
})

describe('RunnerHub metrics: the stats of the runners (warm pool, egress)', () => {
  const stats = (egress: RunnerPollStats['egress'], idle = 1, limit = 4): RunnerPollStats => ({
    warm: { idle, limit },
    egress,
  })
  const egress = (f: ReturnType<typeof fixture>, result: string) =>
    f.counted('raditi_sandbox_egress_total', { result })

  it('takes an older runner’s poll without stats and counts nothing of it', async () => {
    const f = fixture()
    await f.poll()
    for (const value of await f.values('raditi_sandbox_egress_total')) expect(value.value).toBe(0)
    expect(f.hub.presence().warm).toEqual({ idle: 0, limit: 0 })
    expect(await f.counted('raditi_sandbox_warm_pool', { state: 'limit' })).toBe(0)
  })

  it('takes the first counts of a session as its base and counts only their growth', async () => {
    const f = fixture()
    // The runner outlived a restart of core: what it counted before, that core counted.
    await f.poll([], undefined, stats({ ok: 100, forbidden_host: 7 }))
    expect(await egress(f, 'ok')).toBe(0)
    await f.poll([], undefined, stats({ ok: 103, forbidden_host: 7, resolve: 2 }))
    expect(await egress(f, 'ok')).toBe(3)
    expect(await egress(f, 'resolve')).toBe(2)
    expect(await egress(f, 'forbidden_host')).toBe(0)
    // The same counts again — a repeated poll — add nothing.
    await f.poll([], undefined, stats({ ok: 103, forbidden_host: 7, resolve: 2 }))
    expect(await egress(f, 'ok')).toBe(3)
    // An older poll answered late, then a newer one: nothing is counted twice.
    await f.poll([], undefined, stats({ ok: 101, forbidden_host: 7, resolve: 2 }))
    await f.poll([], undefined, stats({ ok: 104, forbidden_host: 7, resolve: 2 }))
    expect(await egress(f, 'ok')).toBe(4)
  })

  it('starts a restarted runner’s new session from its own zero and refuses the retired one', async () => {
    const f = fixture()
    await f.poll([], undefined, stats({ ok: 50 }))
    await f.poll([], undefined, stats({ ok: 60 }))
    expect(await egress(f, 'ok')).toBe(10)
    // A new session: the runner restarted, its counts start again.
    const next = randomUUID()
    await f.poll([], undefined, stats({ ok: 2 }), next)
    await f.poll([], undefined, stats({ ok: 5 }), next)
    expect(await egress(f, 'ok')).toBe(13)
    // The retired session's poll is refused before its counts are read.
    await expect(f.poll([], undefined, stats({ ok: 500 }))).rejects.toMatchObject({
      status: 409,
    })
    expect(await egress(f, 'ok')).toBe(13)
  })

  it('sums the warm pool over the connected sessions and forgets a session that stopped', async () => {
    const f = fixture()
    await f.poll([], undefined, stats({}, 2, 4))
    await f.hub.poll(
      'sandbox-2',
      {
        runnerSession: randomUUID(),
        capacity: 1,
        inventory: [],
        active: [],
        stats: stats({}, 1, 8),
      },
      AbortSignal.timeout(50),
    )
    expect(f.hub.presence().warm).toEqual({ idle: 3, limit: 12 })
    expect(await f.counted('raditi_sandbox_warm_pool', { state: 'idle' })).toBe(3)
    expect(await f.counted('raditi_sandbox_warm_pool', { state: 'limit' })).toBe(12)
    // The first runner restarted as an older one: its poll carries no stats.
    await f.poll([], undefined, undefined, randomUUID())
    expect(f.hub.presence().warm).toEqual({ idle: 1, limit: 8 })
  })

  it('labels the stats only from the closed lists, never an id', async () => {
    const f = fixture()
    await f.poll([], undefined, stats({ ok: 1 }))
    await f.poll([], undefined, stats({ ok: 2, other: 1 }))
    const text = await f.registry.metrics()
    expect(text).not.toContain(f.session)
    expect(text).not.toContain('sandbox-1')
    expect(text).toContain('raditi_sandbox_egress_total{result="other"} 1')
  })
})

describe('RunnerHub metrics: failed calls to the runner', () => {
  it('counts a runner that did not answer in time', async () => {
    const f = fixture()
    const { answer } = await f.prepare({ replyMs: 30 })
    await expect(answer).rejects.toMatchObject({ code: 'RUNNER_UNAVAILABLE' })
    expect(await f.counted('raditi_sandbox_exec_errors_total', { reason: 'timeout' })).toBe(1)
    expect(await f.counted('raditi_sandbox_start_seconds_count', { result: 'error' })).toBe(1)
  })

  it('counts the calls a restarted runner dropped as disconnected', async () => {
    const f = fixture()
    const { answer } = await f.prepare()
    // Another session of the same runner: the first one is retired with its commands.
    await f.hub.poll(
      'sandbox-1',
      { runnerSession: randomUUID(), capacity: 1, inventory: [], active: [] },
      AbortSignal.timeout(50),
    )
    await expect(answer).rejects.toMatchObject({ code: 'RUNNER_UNAVAILABLE' })
    expect(await f.counted('raditi_sandbox_exec_errors_total', { reason: 'disconnected' })).toBe(1)
  })

  it('counts nothing for a cancelled turn or a core that stops', async () => {
    const f = fixture()
    const cancel = new AbortController()
    const { answer } = await f.prepare({ signal: cancel.signal })
    cancel.abort(new Error('cancelled'))
    await expect(answer).rejects.toThrow('cancelled')
    const other = await f.prepare()
    f.hub.close()
    await expect(other.answer).rejects.toMatchObject({ code: 'CORE_STOPPING' })
    for (const value of await f.values('raditi_sandbox_exec_errors_total'))
      expect(value.value).toBe(0)
    expect(await f.counted('raditi_sandbox_start_seconds_count', { result: 'error' })).toBe(0)
  })

  it('labels only from the closed lists, never an id', async () => {
    const f = fixture()
    const { turn, answer, commandId } = await f.prepare({ turn: 2 })
    await f.poll(listed('container-warm', turn, 1))
    await f.report(turn.id, { type: 'created', commandId, containerId: 'container-warm' })
    await f.report(turn.id, { type: 'prepared', commandId, containerId: 'container-warm' })
    await answer
    await f.prepare({ replyMs: 30 }).then(({ answer: late }) => late.catch(() => {}))
    await new Promise((resolve) => setTimeout(resolve, 60))
    const text = await f.registry.metrics()
    for (const id of [turn.id, turn.fence.taskId, turn.fence.siteId, f.session, 'sandbox-1'])
      expect(text).not.toContain(id)
    expect(text).not.toMatch(/container-warm|session-a|ws1/)
  })
})
