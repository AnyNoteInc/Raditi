import { randomUUID } from 'node:crypto'

import { Registry } from '@prometheus-io/client'
import { runnerReportSchema, type TurnAssignment, type TurnPlan } from '@repo/domain'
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
  const poll = (inventory: Inventory = [], signal = AbortSignal.timeout(100)) =>
    hub.poll('sandbox-1', { runnerSession: session, capacity: 4, inventory, active: [] }, signal)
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
    expect(f.hub.presence()).toEqual({ connected: 0, lastSeenAt: null })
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
