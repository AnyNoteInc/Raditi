import { Counter, Gauge, Histogram, type Registry } from '@prometheus-io/client'

/**
 * The metrics of the sandbox side as core sees it (docs/plan/112-tech-dashboards.md, 3.7): the
 * runners that poll, the start of a turn's container, the snapshots of sessions and the calls to
 * the runner that failed. Every label value comes from a closed list below: no task, session,
 * workspace, runner or container id ever becomes a label.
 */
export const sandboxStartResults = ['ok', 'error'] as const
export type SandboxStartResult = (typeof sandboxStartResults)[number]

export const warmResults = ['hit', 'miss'] as const
export type WarmResult = (typeof warmResults)[number]

/**
 * What core can time of a turn's preparation on a runner: until the runner reports the container
 * (`created`), and from then until it reports the turn prepared — the bundle, the restore of the
 * previous snapshot and the files, which only the runner tells apart.
 */
export const preparePhases = ['sandbox_start', 'workspace'] as const
export type PreparePhase = (typeof preparePhases)[number]

export const snapshotOps = ['save', 'restore'] as const
export type SnapshotOp = (typeof snapshotOps)[number]

export const snapshotResults = ['ok', 'error'] as const
export type SnapshotResult = (typeof snapshotResults)[number]

export const snapshotErrorReasons = ['s3', 'crypto', 'timeout', 'other'] as const
export type SnapshotErrorReason = (typeof snapshotErrorReasons)[number]

export const execErrorReasons = ['timeout', 'disconnected', 'refused', 'lost', 'other'] as const
export type ExecErrorReason = (typeof execErrorReasons)[number]

/** What the runner API knows of its runners at a scrape. */
export interface RunnerPresence {
  /** Runner sessions core has not given up. */
  connected: number
  /** Unix time in ms of the latest poll of any runner; null before the first one. */
  lastSeenAt: number | null
}

export interface SandboxMetrics {
  /** The source of the runner gauges, read at each scrape; the latest one set wins. */
  watchRunners(source: () => RunnerPresence): void
  sandboxStart(result: SandboxStartResult, seconds: number): void
  warm(result: WarmResult): void
  preparePhase(phase: PreparePhase, seconds: number): void
  /** `bytes` only for a snapshot that was saved or read. */
  snapshot(op: SnapshotOp, result: SnapshotResult, seconds: number, bytes?: number): void
  snapshotError(op: SnapshotOp, reason: SnapshotErrorReason): void
  execError(reason: ExecErrorReason): void
}

const KIB = 1024
const MIB = 1024 * KIB
const GIB = 1024 * MIB

export const sandboxStartBuckets = [0.25, 0.5, 1, 2, 5, 10, 20, 30, 60, 120]
export const prepareBuckets = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 30, 60, 120]
/** A seal waits for its runner up to five minutes (runnerReplyMs.seal). */
export const snapshotBuckets = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300]
export const snapshotByteBuckets = [
  64 * KIB,
  256 * KIB,
  MIB,
  4 * MIB,
  16 * MIB,
  64 * MIB,
  256 * MIB,
  GIB,
  2 * GIB,
]

const made = new WeakMap<Registry, SandboxMetrics>()

/**
 * The sandbox metrics of `registry`, made once: the runner API and the sessions module both
 * count into them, and a registry refuses a second metric of one name.
 */
export function sandboxMetrics(registry: Registry): SandboxMetrics {
  let metrics = made.get(registry)
  if (!metrics) {
    metrics = createSandboxMetrics(registry)
    made.set(registry, metrics)
  }
  return metrics
}

function createSandboxMetrics(registry: Registry): SandboxMetrics {
  let runners: (() => RunnerPresence) | undefined
  new Gauge({
    name: 'raditi_runners_connected',
    help: 'Sandbox runners whose sessions core has not given up',
    registers: [registry],
    collect() {
      if (runners) this.set(runners().connected)
    },
  })
  new Gauge({
    name: 'raditi_runner_last_seen_timestamp_seconds',
    help: 'Unix time of the latest poll of any sandbox runner; 0 until one polled this core',
    registers: [registry],
    collect() {
      const seen = runners?.().lastSeenAt
      if (seen !== null && seen !== undefined) this.set(seen / 1000)
    },
  })
  const start = new Histogram({
    name: 'raditi_sandbox_start_seconds',
    help: 'From the prepare of a turn sent to a runner to its container reported, or to its failure',
    labelNames: ['result'],
    buckets: sandboxStartBuckets,
    registers: [registry],
  })
  const warm = new Counter({
    name: 'raditi_sandbox_warm_total',
    help: 'Turn containers a runner reported: a warm one of an earlier turn (hit) or a new one (miss)',
    labelNames: ['result'],
    registers: [registry],
  })
  const prepare = new Histogram({
    name: 'raditi_turn_prepare_seconds',
    help: 'Phases of the preparation of a turn on a runner; workspace holds the bundle, the restore and the files',
    labelNames: ['phase'],
    buckets: prepareBuckets,
    registers: [registry],
  })
  const snapshotSeconds = new Histogram({
    name: 'raditi_snapshot_seconds',
    help: 'Saving or reading a session snapshot in core; a restore on a runner counts only its manifest and signed links',
    labelNames: ['op', 'result'],
    buckets: snapshotBuckets,
    registers: [registry],
  })
  const snapshotBytes = new Histogram({
    name: 'raditi_snapshot_bytes',
    help: 'Encrypted bytes of a session snapshot saved, or to be read for a restore',
    labelNames: ['op'],
    buckets: snapshotByteBuckets,
    registers: [registry],
  })
  const snapshotErrors = new Counter({
    name: 'raditi_snapshot_errors_total',
    help: 'Failed saves and restores of session snapshots by the cause core saw first',
    labelNames: ['op', 'reason'],
    registers: [registry],
  })
  const execErrors = new Counter({
    name: 'raditi_sandbox_exec_errors_total',
    help: 'Commands to a runner and agent output streams that failed, by cause',
    labelNames: ['reason'],
    registers: [registry],
  })
  // Each closed label set is there from the start, so rate() sees the first failure.
  for (const result of warmResults) warm.inc({ result }, 0)
  for (const op of snapshotOps)
    for (const reason of snapshotErrorReasons) snapshotErrors.inc({ op, reason }, 0)
  for (const reason of execErrorReasons) execErrors.inc({ reason }, 0)
  return {
    watchRunners(source) {
      runners = source
    },
    sandboxStart(result, seconds) {
      start.observe({ result }, seconds)
    },
    warm(result) {
      warm.inc({ result })
    },
    preparePhase(phase, seconds) {
      prepare.observe({ phase }, seconds)
    },
    snapshot(op, result, seconds, bytes) {
      snapshotSeconds.observe({ op, result }, seconds)
      if (bytes !== undefined) snapshotBytes.observe({ op }, bytes)
    },
    snapshotError(op, reason) {
      snapshotErrors.inc({ op, reason })
    },
    execError(reason) {
      execErrors.inc({ reason })
    },
  }
}
