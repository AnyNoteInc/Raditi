import { createHash, randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'

import { Logger, type OnApplicationShutdown } from '@nestjs/common'
import {
  conflict,
  coreStopping,
  execLost,
  isDomainError,
  leaseLost,
  MAX_SANDBOX_LEASE_MS,
  type RunnerFeature,
  runnerCommandSchema,
  runnerFailure,
  runnerLimits,
  runnerTimings,
  runnerUnavailable,
  sandboxEgressResults,
  TURN_PUBLICATION_GRACE_MS,
  type RunnerCandidatePart,
  type RunnerCommand,
  type RunnerOpenTasksRequest,
  type RunnerPollRequest,
  type RunnerPollStats,
  type RunnerPrepareTimings,
  type RunnerReport,
  type SandboxEgressResult,
  type SandboxInfo,
  type SandboxLabels,
  type SiteLeaseFence,
  type SiteLeaseStore,
  type TurnAssignment,
  type TurnAssignmentOutcome,
  type TurnAssignmentStore,
  type TurnBundleSource,
  type TurnFileRoot,
  type TurnInboxFile,
  type TurnEvidence,
  type runnerReconcileRequestSchema,
} from '@repo/domain'
import { throttledLogger, type ThrottledLog } from '@repo/observability'
import { z } from 'zod'

import type { ExecErrorReason, RunnerPresence, SandboxMetrics } from '../metrics/sandbox-metrics.ts'
import { ExecStream } from './exec-stream.ts'
import { RunnerApiError } from './runner-api-error.ts'

type Envelope = 'commandId' | 'assignmentId' | 'fence' | 'ttlMs'
type Body<C> = C extends unknown ? Omit<C, Envelope> : never
/** A command as the executor writes it; the hub adds its id, assignment, fence and TTL. */
export type RunnerCommandBody = Body<RunnerCommand>
export type RunnerReportType = RunnerReport['type']
export type ReportOf<T extends RunnerReportType> = Extract<RunnerReport, { type: T }>
export type RunnerReconcileRequest = z.infer<typeof runnerReconcileRequestSchema>
export type CandidatePart = RunnerCandidatePart
export type CandidateParts = Partial<Record<CandidatePart, { bytes: Uint8Array; sha256: string }>>
export interface ClaimedRunner {
  id: string
  session: string
}

/** A delivered command older than this on receipt is dropped by the runner. */
const COMMAND_TTL_MS = 60_000
const SWEEP_MS = 5_000
const RETIRED_SESSIONS = 16
/**
 * Polls in a row that miss a delivered prepare before it goes out again: the first may have
 * been sent before the answer that carried it arrived.
 */
const PREPARE_MISSED_POLLS = 2

const binaryHeadersSchema = z.object({
  session: z.uuid(),
  epoch: z.coerce.number().int().positive().max(2_147_483_647),
  command: z.uuid(),
})
export type RunnerBinaryHeaders = Record<keyof z.infer<typeof binaryHeadersSchema>, unknown>

interface RunnerSession {
  readonly runnerId: string
  readonly id: string
  lastSeen: number
  polling: number
  /** Only the newest poll of a session waits; an older one answers empty. */
  generation: number
  inventory: RunnerReconcileRequest['inventory']
  inventoryAt: number
  queue: RunnerCommand[]
  wake: (() => void) | undefined
  gone: boolean
  /** What its latest poll named beyond the first protocol (runnerFeatures). */
  features: ReadonlySet<RunnerFeature>
  /** The turns its latest poll said it can run at once: its free places and its active turns. */
  slots: number
  /** The warm pool its latest poll reported; absent — that poll carried no stats. */
  warm?: RunnerPollStats['warm']
  /**
   * The highest egress counts any poll of the session reported (they are cumulative since the
   * session began): core counts only what grows past them. Absent until its first poll with stats
   * here, which only sets them — what came before was counted by an earlier core, if by any.
   */
  egress?: Record<SandboxEgressResult, number>
}

interface OpenCommand {
  /** Queued as sent; a prepare or an adoption for work is rewritten when a poll takes it. */
  command: RunnerCommand
  readonly answers: readonly RunnerReportType[]
  settled: boolean
  /** A poll took it: the runner may carry it out from now on. */
  delivered: boolean
  /** A delivered prepare the runner's polls miss: since when, and how many polls in a row. */
  missing?: { since: number; polls: number }
  /** performance.now() by which the turn ends: its remaining time is counted at delivery. */
  readonly deadline?: number
  resolve(report: RunnerReport): void
  reject(error: unknown): void
  cleanup(): void
  readonly bundle?: TurnBundleSource
  readonly inbox?: readonly TurnInboxFile[]
  readonly projectFiles?: readonly TurnInboxFile[]
  readonly skillFiles?: readonly TurnInboxFile[]
  readonly dataKey?: () => Promise<Uint8Array>
  readonly candidates?: CandidateParts
  readonly onCreated?: (containerId: string) => Promise<void>
  readonly onDispatched?: () => void
  readonly onVacated?: () => void
  created?: Promise<void>
  /** performance.now() when a prepare was sent, and when its container was reported (metrics). */
  readonly sentAt?: number
  createdAt?: number
}

/** A capture with a base: its turn has a repository, and the runner uploads its candidate. */
const capturesCandidate = (command: RunnerCommand): boolean =>
  command.type === 'capture' && command.baseSha !== undefined

/** A turn that waits for a runner session with a free slot. */
interface PendingReservation {
  done: boolean
  expiring: boolean
  resolve(runner: ClaimedRunner): void
  reject(error: unknown): void
}

export interface SendOptions<T extends RunnerReportType> {
  answers: readonly T[]
  /** How long core waits for the answer; the command's TTL is at most this. */
  replyMs: number
  signal?: AbortSignal
  /** The epoch the caller drives: refused once recovery took the turn over under a newer one. */
  epoch?: number
  /**
   * performance.now() by which the turn ends. The remaining time of a prepare or an adoption for
   * work is counted when a poll takes it; one that ran out by then is never delivered.
   */
  deadline?: number
  /** Served at runnerBundlePath() while a prepare is open (docs/plan/84-projects.md, ПР12). */
  bundle?: TurnBundleSource
  /** Served at runnerInboxPath() while a prepare is open, by their place in its command. */
  inbox?: readonly TurnInboxFile[]
  /** Served at runnerFilePath(…, 'project', n) while a prepare is open (docs/plan/84, ПР8). */
  projectFiles?: readonly TurnInboxFile[]
  /** Served at runnerFilePath(…, 'skills', n) while a prepare is open (docs/plan/97, Нв13). */
  skillFiles?: readonly TurnInboxFile[]
  /** Served at runnerKeyPath() while a prepare with restore or a seal is open. */
  dataKey?: () => Promise<Uint8Array>
  /** Filled by runnerCandidatePath() uploads while a capture is open. */
  candidates?: CandidateParts
  /** Runs once, on the `created` report of a prepare. */
  onCreated?: (containerId: string) => Promise<void>
  /** Runs once, when a poll takes the command: from then on the runner may carry it out. */
  onDispatched?: () => void
  /**
   * Runs when the runner answers a prepare with `failed{absent}` before any container of the
   * turn was reported: proof that it left none (spec §8). Never on `destroyed`.
   */
  onVacated?: () => void
}

/** The core side of one turn on a runner: its fence, runner session and open commands. */
export class LiveAssignment {
  containerId: string | undefined
  /** A `destroyed` report arrived: the container is gone. */
  gone = false
  /**
   * The container core knew that the runner reported removed: proof that it is gone. A report
   * for a container core did not know only sets `gone`, which a newer epoch asks again.
   */
  goneContainer: string | undefined
  /**
   * A poll took the turn's prepare, and its runner session has not said since that it holds
   * nothing of the turn: the turn takes a slot of that session, whether or not core still waits
   * for the prepare.
   */
  slot = false
  exec: ExecStream | undefined
  readonly commands = new Map<string, OpenCommand>()
  readonly answered = new Set<string>()

  constructor(
    readonly id: string,
    public fence: SiteLeaseFence,
    public runner: ClaimedRunner,
    public credentials: readonly string[],
    public expiresAt: number,
  ) {}
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const clampMs = (ms: number) => Math.max(1, Math.min(MAX_SANDBOX_LEASE_MS, Math.floor(ms)))
const superseded = () => conflict('The turn was taken over under a newer fence')
/** Ends the session's waiting poll: it looks at the waiting turns and its queue again. */
function wakeSession(session: RunnerSession): void {
  session.wake?.()
}

/**
 * The command with what is left of its turn when a poll takes it. A runner that cannot extend
 * its turns (`extend` not among its features) gets the whole old turn instead: it never learns a
 * later deadline, and the turn ends with this one (docs/plan/70-turn-without-time-limit.md, ВР4).
 */
function withRemaining(
  command: RunnerCommand,
  remainingMs: number,
  extendable: boolean,
): RunnerCommand {
  if (!extendable) remainingMs = Math.max(remainingMs, MAX_SANDBOX_LEASE_MS)
  if (command.type === 'prepare')
    return {
      ...command,
      remainingMs,
      ttlMs: Math.min(COMMAND_TTL_MS, remainingMs),
      sandbox: {
        ...command.sandbox,
        hardTimeoutMs: extendable
          ? Math.min(command.sandbox.hardTimeoutMs, remainingMs)
          : remainingMs,
      },
    }
  if (command.type === 'adopt' && command.work)
    return { ...command, work: { ...command.work, remainingMs } }
  return command
}

/** Only a code: messages of storage and database errors stay out of the log. */
const logged = (error: unknown) =>
  new Error(isDomainError(error) ? error.code : error instanceof Error ? error.name : 'unknown')

function lostLease(error: unknown): boolean {
  return (
    isDomainError(error) &&
    (error.code === 'LEASE_LOST' ||
      (error.code === 'TURN_INTERRUPTED' && error.message === 'lease_lost'))
  )
}

/** Why a turn that waited for a runner is given up: one of the journal's fixed reasons. */
type AbandonReason = NonNullable<TurnEvidence['reason']>
const interruptions: readonly string[] = ['cancelled', 'timeout', 'lease_lost']

/** The owner's own reason (LeaseGuard aborts with it); anything else is a failed run. */
function abandonReason(aborted: unknown): AbandonReason {
  return isDomainError(aborted) &&
    aborted.code === 'TURN_INTERRUPTED' &&
    interruptions.includes(aborted.message)
    ? (aborted.message as AbandonReason)
    : 'run_failed'
}

export interface RunnerHubDependencies {
  /**
   * `abandon` is also told why the turn is given up while it waits for a runner. Nobody has
   * journaled that yet, and the product store closes the TaskTurn in the same transaction: with
   * the reason a client's cancel ends `cancelled`, not `failed`. A store that keeps no TaskTurn
   * ignores it.
   */
  assignments: TurnAssignmentStore & {
    abandon(id: string, outcome?: TurnAssignmentOutcome, reason?: AbandonReason): Promise<boolean>
  }
  leases: Pick<SiteLeaseStore, 'assert'>
  /**
   * Of these tasks, the ones not ended that a turn of this runner ran (docs/plan/93): what the
   * runner's warm containers wait for. Absent — the route answers NOT_FOUND, and the runner
   * removes every waiting container.
   */
  openTasks?(runnerId: string, taskIds: readonly string[]): Promise<readonly string[]>
  logger?: { warn(message: string): void }
  /** The sandbox metrics (docs/plan/112-tech-dashboards.md, 3.7); absent — nothing is counted. */
  metrics?: SandboxMetrics
}

/**
 * Core's side of the pull protocol (spec §8 «Раннер на песочной ВМ»), independent of HTTP.
 * Runners long-poll for commands and post reports; executors send commands and await their
 * answers. Every runner request is checked along token → runner id → the assignment's runner
 * session → epoch. P2 runs one core replica, so commands and output live in memory: a restarted
 * core leaves unfinished turns to recovery.
 */
export class RunnerHub implements OnApplicationShutdown {
  readonly #sessions = new Map<string, RunnerSession>()
  readonly #retired = new Map<string, string[]>()
  readonly #live = new Map<string, LiveAssignment>()
  /** In the order the turns began to wait: the oldest gets the next free slot. */
  readonly #pending = new Map<string, PendingReservation>()
  /**
   * Reserved before key issuance: the slot of this runner session is taken, and nothing durable
   * says so. The assignment is bound to the runner only by claim(), when its prepare goes out.
   */
  readonly #reserved = new Map<string, ClaimedRunner>()
  #sweep: NodeJS.Timeout | undefined
  #closed = false
  readonly #warn: ThrottledLog
  /** Date.now() of the latest poll of any runner session: the heartbeat the alerts watch. */
  #lastSeenAt: number | null = null

  constructor(private readonly deps: RunnerHubDependencies) {
    const logger = deps.logger ?? new Logger('RunnerHub')
    this.#warn = throttledLogger((line) => logger.warn(line))
    deps.metrics?.watchRunners(() => this.presence())
  }

  /** The runners now: a poll held right now counts as seen now. No runner is named. */
  presence(): RunnerPresence {
    let connected = 0
    let holding = false
    const warm = { idle: 0, limit: 0 }
    for (const session of this.#sessions.values()) {
      if (session.gone) continue
      connected += 1
      if (session.polling > 0) holding = true
      warm.idle += session.warm?.idle ?? 0
      warm.limit += session.warm?.limit ?? 0
    }
    return { connected, lastSeenAt: holding ? Date.now() : this.#lastSeenAt, warm }
  }

  // --- Executor side ----------------------------------------------------------------------------

  /**
   * Waits until a runner session with a free slot reserves the turn: its VM is the one the
   * turn's key is bound to. The reservation lives in this core's memory only — the assignment
   * stays unclaimed until claim(), so a turn that core gives up, or leaves behind when it dies,
   * before its prepare went out is closed as one no runner ever took (spec §8, proof 1). Without
   * a runner after runnerTimings.claimTimeoutMs, or when `signal` aborts, the assignment is
   * closed so that no runner takes it any more.
   */
  reserve(assignmentId: string, signal: AbortSignal): Promise<ClaimedRunner> {
    this.#assertOpen()
    signal.throwIfAborted()
    if (this.#pending.has(assignmentId) || this.#reserved.has(assignmentId))
      throw conflict('The turn already waits for a runner')
    const deferred = Promise.withResolvers<ClaimedRunner>()
    const done = () => {
      pending.done = true
      this.#pending.delete(assignmentId)
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
    }
    const pending: PendingReservation = {
      done: false,
      expiring: false,
      resolve: (runner) => {
        if (pending.done) return
        done()
        deferred.resolve(runner)
      },
      reject: (error) => {
        if (pending.done) return
        done()
        deferred.reject(error)
      },
    }
    const expire = (error: unknown, reason: AbandonReason) => {
      if (pending.done || pending.expiring) return
      // From here no poll reserves it. Nothing but claim() binds a turn to a runner, and that
      // comes after its reservation: whatever the store answers, no runner has or gets the turn.
      pending.expiring = true
      const settle = () => pending.reject(error)
      this.deps.assignments.abandon(assignmentId, 'failed', reason).then(settle, settle)
    }
    const onAbort = () => expire(signal.reason, abandonReason(signal.reason))
    const timer = setTimeout(
      () => expire(runnerUnavailable(), 'run_failed'),
      runnerTimings.claimTimeoutMs,
    )
    signal.addEventListener('abort', onAbort, { once: true })
    this.#pending.set(assignmentId, pending)
    for (const session of this.#sessions.values()) wakeSession(session)
    return deferred.promise
  }

  /**
   * Binds the assignment to `runner`, the session that reserved it — durably, and only now that
   * its prepare is about to be queued: before this no container of the turn can come to exist,
   * after it one may. RUNNER_UNAVAILABLE when that session no longer holds the reservation (it
   * restarted or went silent: the turn's key is bound to its VM, so no other one takes its
   * place) or the store does not answer; CONFLICT when the assignment was closed meanwhile. The
   * reservation stays until attach() or forgetReservation().
   */
  async claim(assignmentId: string, runner: ClaimedRunner): Promise<void> {
    this.#assertOpen()
    const reserved = () => {
      const held = this.#reserved.get(assignmentId)
      return (
        held?.id === runner.id &&
        held.session === runner.session &&
        this.session(runner.id) === runner.session
      )
    }
    if (!reserved()) throw runnerUnavailable('The sandbox runner of the turn disconnected')
    let claimed
    try {
      claimed = await this.deps.assignments.claim({
        ids: [assignmentId],
        runnerId: runner.id,
        runnerSession: runner.session,
        limit: 1,
      })
    } catch (error) {
      this.#warn('runner claim', logged(error))
      throw runnerUnavailable('The turn could not be bound to its sandbox runner')
    }
    // Closed meanwhile — given up, or past its deadline: nothing of it is handed out.
    if (claimed.length !== 1) throw conflict('The turn assignment can no longer be claimed')
    this.#assertOpen()
    if (!reserved()) throw runnerUnavailable('The sandbox runner of the turn disconnected')
  }

  /** A turn given up before its prepare created no container: the reserved slot is free again. */
  forgetReservation(assignmentId: string): void {
    const runner = this.#reserved.get(assignmentId)
    if (!runner) return
    this.#reserved.delete(assignmentId)
    const session = this.#sessions.get(runner.id)
    if (session?.id === runner.session && !session.gone) wakeSession(session)
  }

  /** The live state of an assignment under `fence`; a newer epoch drops the older commands. */
  attach(input: {
    id: string
    fence: SiteLeaseFence
    runner: ClaimedRunner
    credentials: readonly string[]
    remainingMs: number
    containerId?: string
  }): LiveAssignment {
    this.#assertOpen()
    const expiresAt = performance.now() + input.remainingMs + TURN_PUBLICATION_GRACE_MS
    // Only the fence goes on the wire: a lease grant also carries its expiry and clock.
    const { siteId, taskId, operation, epoch } = input.fence
    const fence = { siteId, taskId, operation, epoch }
    let live = this.#live.get(input.id)
    if (!live) {
      live = new LiveAssignment(input.id, fence, input.runner, input.credentials, expiresAt)
      this.#live.set(input.id, live)
    } else {
      if (live.fence.epoch !== fence.epoch) {
        const error = superseded()
        for (const open of live.commands.values()) this.#reject(open, error)
        live.exec?.fail(error)
        live.exec = undefined
        // Only a proven removal carries over; the new owner asks the runner about the rest.
        if (live.goneContainer === undefined) live.gone = false
      }
      // The prepare went to another session of the runner: this one holds nothing of it yet.
      if (live.runner.session !== input.runner.session) live.slot = false
      live.fence = fence
      live.runner = input.runner
      live.expiresAt = expiresAt
      if (input.credentials.length > 0) live.credentials = input.credentials
    }
    if (input.containerId) live.containerId = input.containerId
    // The same JavaScript turn transfers the slot to live/prepare accounting.
    this.#reserved.delete(input.id)
    this.#ensureSweep()
    return live
  }

  /** Queues a command for the assignment's runner session and waits for one of `answers`. */
  send<T extends RunnerReportType>(
    live: LiveAssignment,
    body: RunnerCommandBody,
    options: SendOptions<T>,
  ): Promise<ReportOf<T>> {
    this.#assertOpen()
    if (options.epoch !== undefined && options.epoch !== live.fence.epoch)
      return Promise.reject(superseded())
    if (live.gone) {
      this.deps.metrics?.execError('lost')
      return Promise.reject(execLost('The runner removed the turn container'))
    }
    const session = this.#connected(live)
    if (!session) {
      this.deps.metrics?.execError('disconnected')
      return Promise.reject(runnerUnavailable('The sandbox runner of the turn is not connected'))
    }
    options.signal?.throwIfAborted()
    const replyMs = clampMs(options.replyMs)
    const command = runnerCommandSchema.parse({
      ...body,
      commandId: randomUUID(),
      assignmentId: live.id,
      fence: live.fence,
      ttlMs: Math.min(COMMAND_TTL_MS, replyMs),
    })
    const deferred = Promise.withResolvers<ReportOf<T>>()
    const onAbort = () => this.#reject(open, options.signal?.reason)
    const timer = setTimeout(
      () =>
        this.#fail(open, runnerUnavailable('The sandbox runner did not answer in time'), 'timeout'),
      replyMs,
    )
    const open: OpenCommand = {
      command,
      answers: options.answers,
      settled: false,
      delivered: false,
      ...(options.deadline !== undefined ? { deadline: options.deadline } : {}),
      resolve: (report) => deferred.resolve(report as ReportOf<T>),
      reject: (error) => deferred.reject(error),
      cleanup: () => {
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', onAbort)
        // By id: a poll that failed to deliver it put back the copy it rewrote.
        const index = session.queue.findIndex((queued) => queued.commandId === command.commandId)
        if (index >= 0) session.queue.splice(index, 1)
      },
      ...(options.bundle ? { bundle: options.bundle } : {}),
      ...(options.inbox ? { inbox: options.inbox } : {}),
      ...(options.projectFiles ? { projectFiles: options.projectFiles } : {}),
      ...(options.skillFiles ? { skillFiles: options.skillFiles } : {}),
      ...(options.dataKey ? { dataKey: options.dataKey } : {}),
      ...(options.candidates ? { candidates: options.candidates } : {}),
      ...(options.onCreated ? { onCreated: options.onCreated } : {}),
      ...(options.onDispatched ? { onDispatched: options.onDispatched } : {}),
      ...(options.onVacated ? { onVacated: options.onVacated } : {}),
      ...(command.type === 'prepare' ? { sentAt: performance.now() } : {}),
    }
    live.commands.set(command.commandId, open)
    options.signal?.addEventListener('abort', onAbort, { once: true })
    session.queue.push(command)
    wakeSession(session)
    return deferred.promise
  }

  /** A command without an answer (abort): delivered if the runner session is still there. */
  post(live: LiveAssignment, body: RunnerCommandBody, epoch = live.fence.epoch): void {
    const session = this.#connected(live)
    if (!session || live.gone || epoch !== live.fence.epoch) return
    const command = runnerCommandSchema.parse({
      ...body,
      commandId: randomUUID(),
      assignmentId: live.id,
      fence: live.fence,
      ttlMs: COMMAND_TTL_MS,
    })
    live.answered.add(command.commandId)
    session.queue.push(command)
    wakeSession(session)
  }

  /**
   * The turn was renewed (docs/plan/70-turn-without-time-limit.md, ВР4): core keeps it
   * `remainingMs` more, and a runner that can extends its container with it. One lost on the
   * way is made up by the next renewal; a runner without `extend` keeps its first deadline.
   */
  extend(live: LiveAssignment, remainingMs: number, epoch = live.fence.epoch): void {
    if (epoch !== live.fence.epoch || live.gone) return
    const extendable = this.extendable(live)
    if (extendable)
      live.expiresAt = Math.max(
        live.expiresAt,
        performance.now() + remainingMs + TURN_PUBLICATION_GRACE_MS,
      )
    if (extendable) this.post(live, { type: 'extend', remainingMs: clampMs(remainingMs) }, epoch)
  }

  /**
   * The turns the connected runners can run at once (plan 70, ВР17): what each one's latest poll
   * reported. A runner that stopped polling counts for nothing once core gives its session up.
   */
  turnSlots(): number {
    let slots = 0
    for (const session of this.#sessions.values()) if (!session.gone) slots += session.slots
    return slots
  }

  /** Whether the runner session of the turn extends its turns (`extend` among its features). */
  extendable(live: LiveAssignment): boolean {
    return this.#connected(live)?.features.has('extend') ?? false
  }

  /**
   * Forgets the assignment once its container is gone or core gave it up, only while `epoch`
   * still drives it: an older owner never drops what recovery took over under a newer one.
   */
  release(live: LiveAssignment, epoch: number): void {
    if (live.fence.epoch === epoch) this.#forget(live)
  }

  #forget(
    live: LiveAssignment,
    released: unknown = conflict('The turn is no longer driven by this core'),
  ): void {
    if (this.#live.get(live.id) !== live) return
    this.#live.delete(live.id)
    for (const open of live.commands.values()) this.#reject(open, released)
    live.exec?.fail(released)
    this.#vacate(live)
  }

  /** The runner holds nothing of the turn any more: its session's held poll gives the slot away. */
  #vacate(live: LiveAssignment): void {
    if (!live.slot) return
    live.slot = false
    const session = this.#connected(live)
    if (session) wakeSession(session)
  }

  /**
   * The runner's connected session, if it has one; with `freshWithinMs`, only while it polls or
   * polled that recently.
   */
  session(runnerId: string, freshWithinMs = Number.POSITIVE_INFINITY): string | undefined {
    const session = this.#sessions.get(runnerId)
    if (!session || session.gone) return undefined
    const fresh = session.polling > 0 || performance.now() - session.lastSeen <= freshWithinMs
    return fresh ? session.id : undefined
  }

  /** Turn containers the connected runners reported in their last poll. */
  inventory(filter: Partial<SandboxLabels>): SandboxInfo[] {
    const now = performance.now()
    const found: SandboxInfo[] = []
    for (const session of this.#sessions.values()) {
      if (session.gone) continue
      for (const container of session.inventory) {
        const labels = container.labels as SandboxLabels
        if (
          (Object.entries(filter) as [keyof SandboxLabels, unknown][]).some(
            ([key, value]) => value !== undefined && labels[key] !== value,
          )
        )
          continue
        found.push({
          id: container.containerId,
          labels: { ...labels },
          createdAt: new Date(Date.now() - container.ageMs - (now - session.inventoryAt)),
        })
      }
    }
    return found
  }

  // --- Runner side ------------------------------------------------------------------------------

  /** The long poll: reserves free slots for waiting turns and returns queued commands. */
  async poll(
    runnerId: string,
    request: RunnerPollRequest,
    signal: AbortSignal,
  ): Promise<{ commands: RunnerCommand[] }> {
    this.#assertServing()
    const session = this.#session(runnerId, request.runnerSession)
    this.#takeStats(session, request.stats)
    session.inventory = request.inventory
    session.inventoryAt = performance.now()
    session.features = new Set(request.features ?? [])
    session.slots = request.capacity + request.active.length
    session.lastSeen = performance.now()
    this.#lastSeenAt = Date.now()
    session.polling += 1
    const generation = ++session.generation
    wakeSession(session)
    const active = new Set(request.active.map((entry) => entry.assignmentId))
    this.#missed(session, active)
    const deadline = performance.now() + runnerTimings.pollHoldMs
    const over = () =>
      session.gone || this.#closed || signal.aborted || session.generation !== generation
    try {
      for (;;) {
        // A poll whose connection closed takes nothing: what waits is the next poll's.
        if (over()) return { commands: [] }
        this.#reserveWaiting(session, request.capacity, active)
        const commands = this.#deliver(session)
        if (commands.length > 0) return { commands }
        const remaining = deadline - performance.now()
        if (remaining <= 0) return { commands: [] }
        // Nothing awaits between the look above and this wait: no wake is lost.
        await new Promise<void>((resolve) => {
          const wake = () => {
            clearTimeout(timer)
            signal.removeEventListener('abort', wake)
            if (session.wake === wake) session.wake = undefined
            resolve()
          }
          const timer = setTimeout(wake, remaining)
          signal.addEventListener('abort', wake, { once: true })
          session.wake = wake
        })
      }
    } finally {
      session.polling -= 1
      session.lastSeen = performance.now()
      this.#lastSeenAt = Date.now()
    }
  }

  /** Commands a failed poll response did not deliver go back to the front of the queue. */
  requeue(runnerId: string, runnerSession: string, commands: readonly RunnerCommand[]): void {
    const session = this.#sessions.get(runnerId)
    if (!session || session.id !== runnerSession || session.gone) return
    const undelivered = commands.filter((command) => {
      const live = this.#live.get(command.assignmentId)
      if (!live) return false
      const open = live.commands.get(command.commandId)
      // Fire-and-forget commands have no open entry; an extension lost here is the next one's.
      return open ? !open.settled : command.type === 'abort' || command.type === 'extend'
    })
    session.queue.unshift(...undelivered)
  }

  async report(runnerId: string, report: RunnerReport): Promise<void> {
    const live = await this.#authorize(
      runnerId,
      report.runnerSession,
      report.assignmentId,
      report.epoch,
    )
    switch (report.type) {
      case 'created':
      case 'prepared': {
        const open = this.#answering(live, report.commandId, ['prepare'])
        if (!open) return
        await this.#created(live, open, report.containerId)
        if (report.type === 'prepared') {
          if (!open.settled) this.#observePrepared(open, report.timings)
          this.#settle(live, open, report)
        }
        return
      }
      case 'adopted': {
        const open = this.#answering(live, report.commandId, ['adopt'])
        if (!open) return
        if (open.command.type === 'adopt' && open.command.containerId !== report.containerId)
          throw RunnerApiError.of('BAD_REQUEST')
        live.containerId = report.containerId
        this.#settle(live, open, report)
        return
      }
      case 'running': {
        const open = this.#answering(live, report.commandId, ['launch', 'resume'])
        if (!open) return
        const command = open.command
        if (command.type === 'resume' && command.execId !== report.execId)
          throw RunnerApiError.of('BAD_REQUEST')
        if (!open.settled) {
          live.exec?.fail(conflict('The agent was re-attached'))
          live.exec = new ExecStream(
            command.type === 'resume'
              ? { execId: report.execId, cursor: command.cursor, eventCount: command.eventCount }
              : { execId: report.execId, cursor: { stdout: 0, stderr: 0 }, eventCount: 0 },
            live.credentials,
          )
        }
        this.#settle(live, open, report)
        return
      }
      case 'output':
      case 'exited': {
        const exec = live.exec
        if (!exec || exec.execId !== report.execId) throw RunnerApiError.of('COMMAND_CLOSED')
        if (report.type === 'output') await exec.deliver(report)
        else await exec.exited(report.exit, report.raw)
        return
      }
      case 'quiesced':
      case 'sealed': {
        const open = this.#answering(live, report.commandId, [
          report.type === 'quiesced' ? 'quiesce' : 'seal',
        ])
        if (open) this.#settle(live, open, report)
        return
      }
      case 'captured': {
        const open = this.#answering(live, report.commandId, ['capture'])
        if (!open) return
        // Parts exactly when the capture named a base (docs/plan/84-projects.md, ПР12): a turn
        // without a repository answers with home alone, and one with a repository with both
        // uploads. The outbox of the agent (docs/plan/66, В8) may come with either.
        const parts: CandidatePart[] = ['outbox']
        if (!capturesCandidate(open.command)) {
          if (report.patch !== undefined || report.untracked !== undefined)
            throw RunnerApiError.of('BAD_REQUEST')
        } else parts.push('patch', 'untracked')
        for (const part of parts) {
          const uploaded = open.candidates?.[part]
          const reported = report[part]
          if (part === 'outbox' && !uploaded && !reported) continue
          if (
            !uploaded ||
            !reported ||
            uploaded.sha256 !== reported.sha256 ||
            uploaded.bytes.byteLength !== reported.sizeBytes
          )
            throw RunnerApiError.of('BAD_REQUEST')
        }
        this.#settle(live, open, report)
        return
      }
      case 'destroyed': {
        if (live.containerId !== undefined && live.containerId !== report.containerId)
          throw RunnerApiError.of('BAD_REQUEST')
        // Proof only for the container core knew; a prepare's never ends here (its `created`).
        if (live.containerId !== undefined) live.goneContainer = report.containerId
        live.containerId = report.containerId
        live.gone = true
        this.#vacate(live)
        const removed = execLost('The runner removed the turn container')
        if (live.exec?.fail(removed)) this.deps.metrics?.execError('lost')
        for (const open of [...live.commands.values()]) {
          if (open.command.type === 'destroy' || open.command.type === 'adopt')
            this.#settle(live, open, report)
          else this.#fail(open, removed, 'lost')
        }
        if (report.commandId) live.answered.add(report.commandId)
        return
      }
      case 'failed': {
        const error = runnerFailure(report.code)
        if (report.commandId) {
          const open = this.#answering(live, report.commandId, [])
          if (!open) return
          // The prepare left no container (P3): believed only before any container was reported.
          if (report.absent && open.command.type === 'prepare' && live.containerId === undefined)
            open.onVacated?.()
          // A runner that fails a prepare before it reported a container has dropped the turn;
          // with one reported it holds the turn until that container is removed.
          if (open.command.type === 'prepare' && live.containerId === undefined) this.#vacate(live)
          // The restore runs on the runner: its failure reaches core only as this code.
          if (
            open.command.type === 'prepare' &&
            report.code === 'SNAPSHOT_LOAD_FAILED' &&
            !open.settled
          )
            this.deps.metrics?.snapshotError('restore', 'other')
          this.#fail(open, error, 'refused')
          live.commands.delete(report.commandId)
          live.answered.add(report.commandId)
        } else if (live.exec) {
          if (live.exec.fail(error, report.raw)) this.deps.metrics?.execError('refused')
        } else
          for (const open of live.commands.values())
            if (open.command.type !== 'destroy') this.#fail(open, error, 'refused')
        return
      }
    }
  }

  /** Containers no unfinished assignment of this runner owns at its epochs; the runner removes them. */
  async reconcile(
    runnerId: string,
    request: RunnerReconcileRequest,
  ): Promise<{ remove: string[] }> {
    this.#assertServing()
    this.#rejectRetired(runnerId, request.runnerSession)
    let owners
    try {
      owners = await this.deps.assignments.unfinished({ runnerId })
    } catch (error) {
      this.#warn('runner reconcile', logged(error))
      // Fails closed: nothing is removed while the owners are unknown.
      throw RunnerApiError.of('UNAVAILABLE')
    }
    const remove: string[] = []
    for (const container of request.inventory)
      if (!owners.some((owner) => this.#owns(owner, container))) remove.push(container.containerId)
    return { remove }
  }

  /**
   * Which tasks of the runner's warm containers may still run a turn (docs/plan/93). Only the
   * current session of the runner asks; an unknown answer fails closed — the runner then removes
   * every waiting container.
   */
  async openTasks(runnerId: string, request: RunnerOpenTasksRequest): Promise<{ open: string[] }> {
    this.#assertServing()
    this.#rejectRetired(runnerId, request.runnerSession)
    const read = this.deps.openTasks
    if (!read) throw RunnerApiError.of('NOT_FOUND')
    try {
      const asked = new Set(request.taskIds)
      return {
        open: [...new Set(await read(runnerId, request.taskIds))].filter((id) => asked.has(id)),
      }
    } catch (error) {
      this.#warn('runner open tasks', logged(error))
      throw RunnerApiError.of('UNAVAILABLE')
    }
  }

  /**
   * Whether an unfinished assignment owns a container of the runner's inventory. Its own container
   * has its turn and an epoch of its fence. A warm container (spec §8, «Тёплая песочница»;
   * docs/plan/93) keeps the labels of the earlier turn of the session that created it — an earlier
   * turn, an earlier epoch — and is the assignment's because the assignment names its exact id:
   * the rule of `sameContainer` in LocalTurnExecutor, which adopts it on the runner.
   */
  #owns(owner: TurnAssignment, container: RunnerReconcileRequest['inventory'][number]): boolean {
    const { labels } = container
    if (
      owner.fence.siteId !== labels.siteId ||
      owner.fence.taskId !== labels.taskId ||
      owner.sessionId !== labels.sessionId ||
      owner.deadlineAt.getTime() <= owner.serverNow.getTime() ||
      labels.leaseEpoch === undefined
    )
      return false
    const live = this.#live.get(owner.id)
    const epoch = live?.fence.epoch ?? owner.fence.epoch
    const known = live?.containerId ?? owner.containerId ?? null
    if (owner.turn === labels.turn)
      return (
        (known === null || known === container.containerId) &&
        labels.leaseEpoch >= owner.firstEpoch &&
        labels.leaseEpoch <= epoch
      )
    return known === container.containerId && labels.turn < owner.turn && labels.leaseEpoch < epoch
  }

  /** The base bundle of an open prepare, after a strict lease check. */
  async bundle(
    runnerId: string,
    assignmentId: string,
    headers: RunnerBinaryHeaders,
  ): Promise<TurnBundleSource> {
    const { live, open } = await this.#binary(runnerId, assignmentId, headers, 'prepare')
    if (!open.bundle) throw RunnerApiError.of('COMMAND_CLOSED')
    await this.#assertLease(live)
    return open.bundle
  }

  /**
   * A file of an open prepare, by its place in the command's `inbox` — or, for `root: 'project'`,
   * its `projectFiles` (docs/plan/84-projects.md, ПР8), for `root: 'skills'` its `skillFiles`
   * (docs/plan/97-skills.md, Нв13) — after a strict lease check.
   */
  async inboxFile(
    runnerId: string,
    assignmentId: string,
    index: number,
    headers: RunnerBinaryHeaders,
    root: TurnFileRoot = 'inbox',
  ): Promise<TurnInboxFile> {
    const { live, open } = await this.#binary(runnerId, assignmentId, headers, 'prepare')
    const files: Record<TurnFileRoot, readonly TurnInboxFile[] | undefined> = {
      inbox: open.inbox,
      project: open.projectFiles,
      skills: open.skillFiles,
    }
    const file = files[root]?.[index]
    if (!file) throw RunnerApiError.of('COMMAND_CLOSED')
    await this.#assertLease(live)
    return file
  }

  /**
   * The data key of an open restore or seal, after a strict lease check. The caller writes it
   * once and zeroes it; the hub keeps no reference.
   */
  async key(
    runnerId: string,
    assignmentId: string,
    purpose: 'restore' | 'seal',
    headers: RunnerBinaryHeaders,
  ): Promise<Uint8Array> {
    const { live, open } = await this.#binary(
      runnerId,
      assignmentId,
      headers,
      purpose === 'restore' ? 'prepare' : 'seal',
    )
    if (!open.dataKey) throw RunnerApiError.of('COMMAND_CLOSED')
    await this.#assertLease(live)
    let key: Uint8Array
    try {
      key = await open.dataKey()
    } catch (error) {
      throw lostLease(error) ? RunnerApiError.leaseLost() : RunnerApiError.of('UNAVAILABLE')
    }
    if (key.byteLength !== 32) {
      key.fill(0)
      throw RunnerApiError.of('INTERNAL')
    }
    return key
  }

  /** Authorizes an upload of an open capture before its body is read. */
  async candidate(
    runnerId: string,
    assignmentId: string,
    part: CandidatePart,
    headers: RunnerBinaryHeaders,
  ): Promise<(bytes: Uint8Array) => void> {
    const { open } = await this.#binary(runnerId, assignmentId, headers, 'capture')
    const parts = open.candidates
    // A capture without a base takes no candidate: its turn has no repository. The outbox of
    // the agent goes with either kind (docs/plan/66, В8).
    if (!parts || (part !== 'outbox' && !capturesCandidate(open.command)))
      throw RunnerApiError.of('COMMAND_CLOSED')
    return (bytes) => {
      if (!open.settled) parts[part] = { bytes, sha256: sha256(bytes) }
    }
  }

  onApplicationShutdown(): void {
    this.close()
  }

  /**
   * Stops driving turns without giving them up: every wait fails with CORE_STOPPING, and the
   * runners keep their turns for the next core's recovery (spec §8 «Устройство раннера»).
   */
  close(): void {
    if (this.#closed) return
    this.#closed = true
    clearInterval(this.#sweep)
    const closing = coreStopping()
    for (const pending of this.#pending.values()) pending.reject(closing)
    for (const session of this.#sessions.values()) this.#retire(session, closing)
    for (const live of [...this.#live.values()]) this.#forget(live, closing)
    this.#reserved.clear()
  }

  // --- Internals --------------------------------------------------------------------------------

  #assertOpen(): void {
    if (this.#closed) throw coreStopping()
  }

  /**
   * A runner request after close: its sessions were retired only in this core's memory, so the
   * runner retries against the next core instead of hearing that its turns are lost.
   */
  #assertServing(): void {
    if (this.#closed) throw RunnerApiError.of('UNAVAILABLE')
  }

  /**
   * Takes queued commands one by one for a poll's answer. A prepare or an adoption for work
   * carries what is left of its turn now, never what was left when it was queued; one that ran
   * out is refused here and never reaches the runner.
   */
  #deliver(session: RunnerSession): RunnerCommand[] {
    const now = performance.now()
    const out: RunnerCommand[] = []
    while (session.queue.length > 0 && out.length < runnerLimits.commands) {
      let queued = session.queue.shift()!
      const live = this.#live.get(queued.assignmentId)
      const open = live?.commands.get(queued.commandId)
      if (open?.deadline !== undefined) {
        const remainingMs = Math.floor(open.deadline - now)
        if (remainingMs <= 0) {
          this.#fail(
            open,
            runnerUnavailable('The turn ran out of time before a runner took it'),
            'timeout',
          )
          continue
        }
        queued = runnerCommandSchema.parse(
          withRemaining(queued, remainingMs, session.features.has('extend')),
        )
        open.command = queued
      }
      if (live && open && !open.delivered) {
        open.delivered = true
        if (queued.type === 'prepare') live.slot = true
        open.onDispatched?.()
      }
      out.push(queued)
    }
    return out
  }

  /**
   * A poll's answer counts as delivered once the socket took it, yet the wire can still lose
   * it. A delivered prepare the session's polls miss — not held, not answered, no container —
   * goes out again, under its commandId, after PREPARE_MISSED_POLLS polls in a row; the runner
   * drops a copy it already took. Missing for runnerTimings.prepareMissingMs, it fails
   * RUNNER_UNAVAILABLE: without proof the turn vacates, but the runner's slot takes the next
   * turn (spec §8). A prepare core gave up meanwhile is not sent again, yet its slot is counted
   * and given away the same way.
   */
  #missed(session: RunnerSession, active: ReadonlySet<string>): void {
    const now = performance.now()
    for (const live of this.#live.values()) {
      if (live.runner.id !== session.runnerId || live.runner.session !== session.id) continue
      for (const open of live.commands.values()) {
        const { command } = open
        if (command.type !== 'prepare' || !open.delivered) continue
        if (open.settled && !live.slot) continue
        if (
          active.has(live.id) ||
          live.containerId !== undefined ||
          session.queue.some((queued) => queued.commandId === command.commandId)
        ) {
          open.missing = undefined
          continue
        }
        const missing = (open.missing ??= { since: now, polls: 0 })
        missing.polls += 1
        if (now - missing.since >= runnerTimings.prepareMissingMs) {
          live.slot = false
          this.#fail(open, runnerUnavailable('The sandbox runner did not take the prepare'), 'lost')
        } else if (!open.settled && missing.polls >= PREPARE_MISSED_POLLS) {
          missing.polls = 0
          session.queue.unshift(command)
        }
      }
    }
  }

  #connected(live: LiveAssignment): RunnerSession | undefined {
    const session = this.#sessions.get(live.runner.id)
    return session && session.id === live.runner.session && !session.gone ? session : undefined
  }

  /** The runner's current session; a new one retires the previous (a restarted runner). */
  #session(runnerId: string, sessionId: string): RunnerSession {
    this.#rejectRetired(runnerId, sessionId)
    let session = this.#sessions.get(runnerId)
    if (session?.id === sessionId) return session
    if (session) {
      this.#retire(session, runnerUnavailable('The sandbox runner restarted'))
      const retired = this.#retired.get(runnerId) ?? []
      this.#retired.set(runnerId, [session.id, ...retired].slice(0, RETIRED_SESSIONS))
    }
    session = {
      runnerId,
      id: sessionId,
      lastSeen: performance.now(),
      polling: 0,
      generation: 0,
      inventory: [],
      inventoryAt: performance.now(),
      queue: [],
      wake: undefined,
      gone: false,
      features: new Set(),
      slots: 0,
    }
    this.#sessions.set(runnerId, session)
    this.#ensureSweep()
    return session
  }

  /**
   * A zombie of a restarted runner, or a session core gave up as silent, stops without touching
   * any container — the newer session or recovery may hold them — and restarts under a new one.
   */
  #rejectRetired(runnerId: string, sessionId: string): void {
    const current = this.#sessions.get(runnerId)
    if (
      this.#retired.get(runnerId)?.includes(sessionId) ||
      (current?.id === sessionId && current.gone)
    )
      throw RunnerApiError.sessionRetired()
  }

  /** Reports and transfers come only from the runner's current session, once it polled. */
  #assertCurrent(runnerId: string, sessionId: string): void {
    this.#rejectRetired(runnerId, sessionId)
    const current = this.#sessions.get(runnerId)
    if (current && current.id !== sessionId) throw RunnerApiError.sessionRetired()
  }

  #retire(session: RunnerSession, error: unknown): void {
    if (session.gone) return
    session.gone = true
    session.queue.length = 0
    wakeSession(session)
    for (const [id, runner] of this.#reserved)
      if (runner.id === session.runnerId && runner.session === session.id) this.#reserved.delete(id)
    // A core that stops leaves its turns to the next one: no call to a runner failed.
    const failed = !this.#closed
    for (const live of this.#live.values()) {
      if (live.runner.id !== session.runnerId || live.runner.session !== session.id) continue
      for (const open of live.commands.values())
        if (failed) this.#fail(open, error, 'disconnected')
        else this.#reject(open, error)
      if (live.exec?.fail(error) && failed) this.deps.metrics?.execError('disconnected')
    }
  }

  /**
   * Gives the session's free slots to the turns that wait longest. Besides the turns the poll
   * names as active, which its capacity already leaves out, a slot is taken by every turn
   * reserved for the session, by every prepare that waits for a poll and by every turn whose
   * prepare a poll took (LiveAssignment.slot) — settled or not: a poll sent before that prepare
   * reached the runner counts neither the turn nor its slot, however long core holds it.
   * Synchronous: two polls of a session never give one slot twice.
   */
  #reserveWaiting(session: RunnerSession, capacity: number, active: ReadonlySet<string>): void {
    if (this.#pending.size === 0) return
    const occupied = new Set<string>()
    for (const live of this.#live.values())
      if (
        live.runner.id === session.runnerId &&
        live.runner.session === session.id &&
        !active.has(live.id) &&
        (live.slot ||
          [...live.commands.values()].some(
            (open) => !open.settled && open.command.type === 'prepare',
          ))
      )
        occupied.add(live.id)
    for (const [id, runner] of this.#reserved)
      if (runner.id === session.runnerId && runner.session === session.id && !active.has(id))
        occupied.add(id)
    let free = Math.min(capacity - occupied.size, runnerLimits.capacity)
    for (const [id, pending] of this.#pending) {
      if (free <= 0) return
      // One whose abandon is under way can no longer be given to a runner.
      if (pending.done || pending.expiring) continue
      const runner = { id: session.runnerId, session: session.id }
      this.#reserved.set(id, runner)
      pending.resolve(runner)
      free -= 1
    }
  }

  async #authorize(
    runnerId: string,
    sessionId: string,
    assignmentId: string,
    epoch: number,
  ): Promise<LiveAssignment> {
    this.#assertServing()
    this.#assertCurrent(runnerId, sessionId)
    const live = this.#live.get(assignmentId)
    if (live) {
      if (live.runner.id !== runnerId) throw RunnerApiError.leaseLost()
      // Another session of this runner holds the turn: this one must not touch its container.
      if (live.runner.session !== sessionId) throw RunnerApiError.sessionRetired()
      if (epoch === live.fence.epoch) return live
      if (epoch < live.fence.epoch) throw RunnerApiError.superseded(live.fence)
      throw RunnerApiError.leaseLost()
    }
    let row
    try {
      row = await this.deps.assignments.get(assignmentId)
    } catch (error) {
      this.#warn('runner assignment lookup', logged(error))
      throw RunnerApiError.of('UNAVAILABLE')
    }
    if (
      row &&
      row.outcome === null &&
      row.runner?.id === runnerId &&
      row.runner.session !== sessionId
    )
      throw RunnerApiError.sessionRetired()
    if (!row || row.outcome !== null || row.runner?.id !== runnerId || epoch > row.fence.epoch)
      throw RunnerApiError.leaseLost()
    // Unfinished and still this runner's, but no core drives it now: recovery takes it over.
    throw RunnerApiError.of('UNAVAILABLE')
  }

  async #binary(
    runnerId: string,
    assignmentId: string,
    headers: RunnerBinaryHeaders,
    type: RunnerCommand['type'],
  ): Promise<{ live: LiveAssignment; open: OpenCommand }> {
    const parsed = binaryHeadersSchema.safeParse(headers)
    if (!parsed.success) throw RunnerApiError.of('BAD_REQUEST')
    const live = await this.#authorize(
      runnerId,
      parsed.data.session,
      assignmentId,
      parsed.data.epoch,
    )
    const open = live.commands.get(parsed.data.command)
    if (!open || open.settled || open.command.type !== type)
      throw RunnerApiError.of('COMMAND_CLOSED')
    return { live, open }
  }

  /** Strict: only a confirmed fence lets a key or a file of the client leave core. */
  async #assertLease(live: LiveAssignment): Promise<void> {
    const owned = await this.deps.leases.assert(live.fence).catch(() => null)
    if (owned === null) throw RunnerApiError.of('UNAVAILABLE')
    if (!owned) throw RunnerApiError.leaseLost()
  }

  /** null for a repeated answer; COMMAND_CLOSED for a command core does not know. */
  #answering(
    live: LiveAssignment,
    commandId: string,
    types: readonly RunnerCommand['type'][],
  ): OpenCommand | null {
    if (live.answered.has(commandId)) return null
    const open = live.commands.get(commandId)
    if (!open) throw RunnerApiError.of('COMMAND_CLOSED')
    if (types.length > 0 && !types.includes(open.command.type))
      throw RunnerApiError.of('BAD_REQUEST')
    return open
  }

  /**
   * The container of a prepare exists. The supervisor takes it over first (its `created` hook),
   * so it removes the container even when anything after this fails; the answer to the runner
   * stands either way, and a failure fails only the prepare.
   */
  async #created(live: LiveAssignment, open: OpenCommand, containerId: string): Promise<void> {
    if (live.containerId !== undefined && live.containerId !== containerId)
      throw RunnerApiError.of('BAD_REQUEST')
    live.containerId = containerId
    if (open.createdAt === undefined) {
      open.createdAt = performance.now()
      this.#observeCreated(live, open, containerId)
    }
    open.created ??= (async () => {
      await open.onCreated?.(containerId)
      const recorded = await this.deps.assignments.recordContainer({
        id: live.id,
        epoch: live.fence.epoch,
        containerId,
      })
      if (!recorded) throw leaseLost('The turn assignment no longer owns its container')
    })()
    await open.created.catch((error: unknown) => this.#reject(open, error))
  }

  #settle(live: LiveAssignment, open: OpenCommand, report: RunnerReport): void {
    if (!open.settled) {
      if (!open.answers.includes(report.type)) {
        this.#fail(open, conflict('The runner answered the command unexpectedly'), 'other')
      } else {
        open.settled = true
        open.cleanup()
        open.resolve(report)
      }
    }
    live.commands.delete(open.command.commandId)
    live.answered.add(open.command.commandId)
  }

  /**
   * Core stops waiting; the command stays known, so late reports are acknowledged. True when
   * this call ended the wait.
   */
  #reject(open: OpenCommand, error: unknown): boolean {
    if (open.settled) return false
    open.settled = true
    open.cleanup()
    open.reject(error)
    return true
  }

  /**
   * #reject for a call to the runner that failed — never for a cancel, a takeover or a stopping
   * core: counted by `reason`, and a prepare without a container counts as a failed start.
   */
  #fail(open: OpenCommand, error: unknown, reason: ExecErrorReason): void {
    if (!this.#reject(open, error)) return
    const metrics = this.deps.metrics
    if (!metrics) return
    metrics.execError(reason)
    if (open.sentAt !== undefined && open.createdAt === undefined)
      metrics.sandboxStart('error', (performance.now() - open.sentAt) / 1000)
  }

  /**
   * The container of a prepare is reported: how long its start took, and whether it is a warm
   * one an earlier turn of the session left (docs/plan/93) — one the runner's last poll already
   * listed under an earlier turn of the same session. Only counts leave here, never an id.
   */
  #observeCreated(live: LiveAssignment, open: OpenCommand, containerId: string): void {
    const metrics = this.deps.metrics
    const { command } = open
    if (!metrics || command.type !== 'prepare') return
    if (open.sentAt !== undefined) {
      const seconds = (performance.now() - open.sentAt) / 1000
      metrics.sandboxStart('ok', seconds)
      metrics.preparePhase('sandbox_start', seconds)
    }
    const { sessionId, turn } = command.sandbox.labels
    const listed = this.#connected(live)?.inventory.find(
      (container) => container.containerId === containerId,
    )
    const warm =
      listed !== undefined && listed.labels.sessionId === sessionId && listed.labels.turn < turn
    metrics.warm(warm ? 'hit' : 'miss')
  }

  /**
   * The workspace of a prepare as core timed it, and the steps within it as the runner did (an
   * older runner reports none). Called once per prepare: a replayed report is settled already.
   */
  #observePrepared(open: OpenCommand, timings: RunnerPrepareTimings | undefined): void {
    const metrics = this.deps.metrics
    if (!metrics) return
    if (open.createdAt !== undefined)
      metrics.preparePhase('workspace', (performance.now() - open.createdAt) / 1000)
    if (timings?.bundleMs !== undefined)
      metrics.preparePhase('bundle_import', timings.bundleMs / 1000)
    if (timings?.restoreMs !== undefined)
      metrics.preparePhase('snapshot_restore', timings.restoreMs / 1000)
    if (timings?.filesMs !== undefined) metrics.preparePhase('files', timings.filesMs / 1000)
  }

  /**
   * The stats of a poll (docs/plan/112-tech-dashboards.md, 3.7). The warm pool stands until the
   * next poll. The egress counts are cumulative over the runner session: only their growth past
   * the highest counts seen of it is counted, so a poll repeated, two polls out of order or a
   * runner restarted under a new session never count anything twice. A session's first counts
   * here are its base: a runner that outlived a restart of core reports what the previous core
   * counted. A retired session's polls are refused before this, and a new session starts anew.
   */
  #takeStats(session: RunnerSession, stats: RunnerPollStats | undefined): void {
    if (!stats) {
      session.warm = undefined
      return
    }
    session.warm = stats.warm
    const last = session.egress
    const seen = {} as Record<SandboxEgressResult, number>
    for (const result of sandboxEgressResults) {
      const count = stats.egress[result] ?? 0
      const before = last?.[result]
      if (before !== undefined && count > before) this.deps.metrics?.egress(result, count - before)
      seen[result] = Math.max(before ?? 0, count)
    }
    session.egress = seen
  }

  #ensureSweep(): void {
    if (this.#sweep || this.#closed) return
    this.#sweep = setInterval(() => this.#sweepOnce(), SWEEP_MS)
    this.#sweep.unref()
  }

  /** Runners silent past runnerTimings.silentAfterMs lose their turns; expired state goes. */
  #sweepOnce(): void {
    const now = performance.now()
    for (const session of this.#sessions.values())
      if (
        !session.gone &&
        session.polling === 0 &&
        now - session.lastSeen > runnerTimings.silentAfterMs
      )
        this.#retire(session, runnerUnavailable('The sandbox runner stopped answering'))
    for (const live of [...this.#live.values()]) if (now > live.expiresAt) this.#forget(live)
  }
}
