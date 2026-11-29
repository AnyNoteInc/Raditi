import { performance } from 'node:perf_hooks'

import {
  assertTurnInbox,
  assertTurnProjectFiles,
  assertTurnSkillFiles,
  badRequest,
  conflict,
  isDomainError,
  leaseLost,
  presignedGetSchema,
  presignedPutSchema,
  MAX_SANDBOX_LEASE_MS,
  runnerTimings,
  runnerUnavailable,
  sandboxSpecSchema,
  sessionStateSchema,
  snapshotSealBaseSchema,
  turnMayHoldInbox,
  type CapturedTurn,
  type DestroyReason,
  type PresignedRequest,
  type SandboxInfo,
  type SandboxLabels,
  type SealedTurnPart,
  type SessionState,
  type SiteLeaseStore,
  type TurnAdoptInput,
  type TurnAgentExec,
  type TurnAssignmentRunner,
  type TurnAssignmentStore,
  type TurnAttachState,
  type TurnExecution,
  type TurnExecutor,
  type TurnOutputBatch,
  type TurnPrepareInput,
  type TurnRawOutput,
  type TurnRestoreSource,
  type TurnSealInput,
  type TurnTakeover,
} from '@repo/domain'

import type { ExecStream } from './exec-stream.ts'
import type { CandidateParts, LiveAssignment, RunnerHub } from './runner-hub.ts'

/** How long core waits for a runner to answer a step of a running turn. */
export const runnerReplyMs = Object.freeze({
  launch: 60_000,
  resume: 60_000,
  adopt: 60_000,
  quiesce: 2 * 60_000,
  capture: 5 * 60_000,
  seal: 5 * 60_000,
  destroy: 2 * 60_000,
})

type Purpose = 'turn' | 'work' | 'removal'

/**
 * Only what the runner needs: the expiry is signed into the URL. P2 presigns only the snapshot
 * parts of the current turn; log chunks (P12) and /workspace/out artifacts (M7) come later.
 */
const wire = ({ method, url, headers }: PresignedRequest) => ({
  method,
  url,
  headers: { ...headers },
})
const get = (request: PresignedRequest) => presignedGetSchema.parse(wire(request))

/** The presigned GET of the home part: the only one a turn restores (TurnRestoreSource). */
function restoreParts(restore: TurnRestoreSource) {
  return { home: get(restore.parts.home) }
}

/**
 * TurnExecutor over the pull protocol: the same steps as LocalTurnExecutor, carried out by the
 * runner VM that claimed the turn's assignment (spec §8 «Раннер на песочной ВМ»). Launch is
 * issued only after a strict lease check; output reaches the supervisor through the journal
 * cursor of an ExecStream.
 */
export class RemoteTurnExecutor implements TurnExecutor {
  readonly kind = 'runner'
  /** The runner session whose address a turn's key was issued for, until its prepare. */
  readonly #reservations = new Map<string, TurnAssignmentRunner>()

  constructor(
    private readonly hub: RunnerHub,
    private readonly leases: Pick<SiteLeaseStore, 'assert'>,
    private readonly assignments: Pick<TurnAssignmentStore, 'get'>,
    private readonly sourceAddress?: (runnerId: string) => string,
  ) {}

  /**
   * Reserves a slot of a runner VM for the turn and names that VM's trusted address. Nothing
   * durable binds the turn to the runner yet: that is prepare's, when the command goes out.
   */
  slots(): number {
    return this.hub.turnSlots()
  }

  async credentialAddress(assignmentId: string, signal: AbortSignal): Promise<string> {
    try {
      const runner = await this.hub.reserve(assignmentId, signal)
      signal.throwIfAborted()
      const source = this.#trustedAddress(runner.id)
      this.#reservations.set(assignmentId, runner)
      return source
    } catch (error) {
      this.forgetCredentialAddress(assignmentId)
      throw error
    }
  }

  forgetCredentialAddress(assignmentId: string): void {
    this.#reservations.delete(assignmentId)
    this.hub.forgetReservation(assignmentId)
  }

  /**
   * The one address RUNNER_TOKENS binds the runner to. A runner without it — an entry without
   * `@ip`, or two hashes with different addresses — cannot get a key: a fault of the platform's
   * configuration, never of the client's input, and nothing of that configuration is repeated.
   */
  #trustedAddress(runnerId: string): string {
    let source: string | undefined
    try {
      source = this.sourceAddress?.(runnerId)
    } catch {
      source = undefined
    }
    if (!source)
      throw runnerUnavailable('The sandbox runner has no trusted address for turn credentials')
    return source
  }

  async prepare(input: TurnPrepareInput, signal: AbortSignal): Promise<TurnExecution> {
    if (input.sandbox.secrets.length !== 0)
      throw badRequest('Turn secrets are installed only after restore')
    // Refused here as the runner's schema refuses it, before a runner is reserved.
    assertTurnInbox(input.inbox ?? [], turnMayHoldInbox(input.sandbox.labels))
    assertTurnProjectFiles(input.projectFiles ?? [], turnMayHoldInbox(input.sandbox.labels))
    assertTurnSkillFiles(input.skillFiles ?? [], turnMayHoldInbox(input.sandbox.labels))
    const restore = input.restore
      ? { manifest: input.restore.manifest, parts: restoreParts(input.restore) }
      : undefined
    const started = performance.now()
    let runner: TurnAssignmentRunner
    try {
      runner =
        this.#reservations.get(input.assignmentId) ??
        (await this.hub.reserve(input.assignmentId, signal))
      signal.throwIfAborted()
      // The VM that reserved the turn — the one its key is bound to — claims it now, durably:
      // an assignment has a runner only once its prepare is handed out (spec §8).
      await this.hub.claim(input.assignmentId, runner)
      signal.throwIfAborted()
    } catch (error) {
      this.forgetCredentialAddress(input.assignmentId)
      throw error
    }
    this.#reservations.delete(input.assignmentId)
    const remainingMs = Math.floor(input.remainingMs - (performance.now() - started))
    const live = this.hub.attach({
      id: input.assignmentId,
      fence: input.fence,
      runner,
      credentials: input.credentials,
      remainingMs,
    })
    const execution = new RemoteTurnExecution(this.hub, this.leases, live, 'turn')
    execution.repository = input.bundle !== undefined
    const bundle = input.bundle
    await this.hub.send(
      live,
      {
        type: 'prepare',
        sandbox: sandboxSpecSchema.parse({
          ...input.sandbox,
          hardTimeoutMs: Math.max(1, Math.min(input.sandbox.hardTimeoutMs, remainingMs)),
          secrets: [],
        }),
        remainingMs: Math.max(1, remainingMs),
        ...(restore ? { restore } : {}),
        // Without one the turn has no repository: the runner makes the working directory empty.
        ...(bundle
          ? {
              bundle: {
                baseSha: bundle.baseSha,
                sandboxBaseSha: bundle.sandboxBaseSha,
                branch: bundle.branch,
                sha256: bundle.sha256,
                sizeBytes: bundle.sizeBytes,
              },
            }
          : {}),
        // The paths and sizes only: the runner fetches each file from core by its place here.
        ...(input.inbox?.length
          ? { inbox: input.inbox.map(({ path, sizeBytes }) => ({ path, sizeBytes })) }
          : {}),
        ...(input.projectFiles?.length
          ? {
              projectFiles: input.projectFiles.map(({ path, sizeBytes }) => ({ path, sizeBytes })),
            }
          : {}),
        ...(input.skillFiles?.length
          ? {
              skillFiles: input.skillFiles.map(({ path, sizeBytes, executable }) => ({
                path,
                sizeBytes,
                executable,
              })),
            }
          : {}),
        driverId: input.driverId,
        prepared: input.prepared,
        argv: input.argv,
        credentials: [...input.credentials],
        ...(input.envValues?.length ? { envValues: [...input.envValues] } : {}),
      },
      {
        answers: ['prepared'],
        replyMs: remainingMs,
        signal,
        // The runner gets what is left when its poll takes the prepare, not what was left here.
        deadline: started + input.remainingMs,
        // Served at runnerBundlePath() only when there is one: else that path is closed.
        ...(bundle ? { bundle } : {}),
        // Served at runnerInboxPath() while the prepare is open.
        ...(input.inbox?.length ? { inbox: input.inbox } : {}),
        // …and those of the project at runnerFilePath(…, 'project', n).
        ...(input.projectFiles?.length ? { projectFiles: input.projectFiles } : {}),
        // …and those of the skills of the account at runnerFilePath(…, 'skills', n) (plan 97).
        ...(input.skillFiles?.length ? { skillFiles: input.skillFiles } : {}),
        ...(input.restore ? { dataKey: input.restore.dataKey } : {}),
        // These run even after the supervisor gave up: a late container is removed, and a
        // prepare that left none frees the site.
        onCreated: () => input.created(execution),
        onDispatched: () => input.dispatched(),
        onVacated: () => input.vacated(),
      },
    )
    return execution
  }

  async adopt(input: TurnAdoptInput, signal: AbortSignal): Promise<TurnExecution | null> {
    signal.throwIfAborted()
    if (input.labels.siteId !== input.fence.siteId || input.labels.taskId !== input.fence.taskId)
      throw badRequest('Adopted container labels differ from the fence')
    const started = performance.now()
    const assignment = await this.assignments.get(input.assignmentId)
    if (!assignment?.runner || assignment.outcome !== null)
      throw conflict('The turn is not held by a runner')
    const live = this.hub.attach({
      id: input.assignmentId,
      fence: input.fence,
      runner: assignment.runner,
      // Core checks the output against them, whatever the runner filters.
      credentials: input.purpose === 'work' ? input.credentials : [],
      remainingMs: input.purpose === 'work' ? input.remainingMs : runnerReplyMs.destroy,
      containerId: input.containerId,
    })
    // The runner already reported this very container removed (P2): nothing to ask it.
    if (input.purpose === 'removal' && live.goneContainer === input.containerId) {
      this.hub.release(live, input.fence.epoch)
      return null
    }
    const answer = await this.hub.send(
      live,
      {
        type: 'adopt',
        containerId: input.containerId,
        labels: input.labels,
        purpose: input.purpose,
        ...(input.purpose === 'work'
          ? {
              work: {
                remainingMs: input.remainingMs,
                driverId: input.driverId,
                // The session that launched the agent still has them: they do not travel again.
                ...(!input.holdsCredentials && input.credentials.length
                  ? {
                      credentials: [...input.credentials],
                      ...(input.envValues?.length ? { envValues: [...input.envValues] } : {}),
                    }
                  : {}),
              },
            }
          : {}),
      },
      {
        answers: ['adopted', 'destroyed'],
        replyMs: runnerReplyMs.adopt,
        signal,
        ...(input.purpose === 'work' ? { deadline: started + input.remainingMs } : {}),
      },
    )
    if (answer.type === 'destroyed') {
      this.hub.release(live, input.fence.epoch)
      return null
    }
    return new RemoteTurnExecution(this.hub, this.leases, live, input.purpose)
  }

  async list(filter: Partial<SandboxLabels>): Promise<SandboxInfo[]> {
    return this.hub.inventory(filter)
  }

  /**
   * The assignment's runner under its current session: the one that launched the agent still
   * holds its credentials, a restarted one does not. An assignment nobody claimed has no runner
   * and no container.
   */
  takeover(assignment: { runner: TurnAssignmentRunner | null }): TurnTakeover | null {
    if (!assignment.runner) return { holdsCredentials: false }
    // A session silent past its poll hold may be gone: taken over now, a removal would time out.
    const session = this.hub.session(assignment.runner.id, runnerTimings.pollHoldMs + 15_000)
    if (!session) return null
    return { runnerSession: session, holdsCredentials: session === assignment.runner.session }
  }
}

/**
 * One owner's hold on the turn's container, under the epoch it was created or adopted with: once
 * recovery took the turn over under a newer one, this owner's commands are refused as CONFLICT.
 */
class RemoteTurnExecution implements TurnExecution {
  #homeBytes: number | undefined
  /** Whether the home part waiting for seal() came with the parts of a repository. */
  #capturedRepository: boolean | undefined
  /**
   * Whether the prepare of this owner imported a repository; unknown for an adopted container.
   * A capture of the other kind is refused before the runner is asked.
   */
  repository: boolean | undefined
  readonly #epoch: number

  constructor(
    private readonly hub: RunnerHub,
    private readonly leases: Pick<SiteLeaseStore, 'assert'>,
    private readonly live: LiveAssignment,
    private readonly purpose: Purpose,
  ) {
    this.#epoch = live.fence.epoch
  }

  get containerId(): string {
    const id = this.live.containerId
    if (!id) throw conflict('The runner has not reported the turn container')
    return id
  }

  async launch(): Promise<TurnAgentExec> {
    this.#allow('turn')
    // Strict: the agent starts only under a confirmed fence; a failed read counts as lost.
    if (!(await this.leases.assert(this.live.fence).catch(() => false)))
      throw leaseLost('Site lease is no longer owned before the agent starts')
    // No time limit (plan 70, ВР1); a runner that cannot extend its turns gets the old one, and
    // its container's deadline ends the agent first.
    await this.hub.send(
      this.live,
      this.hub.extendable(this.live)
        ? { type: 'launch' }
        : { type: 'launch', timeoutMs: MAX_SANDBOX_LEASE_MS },
      { answers: ['running'], replyMs: runnerReplyMs.launch, epoch: this.#epoch },
    )
    return this.#agent()
  }

  async extend(remainingMs: number): Promise<void> {
    this.#allow('turn', 'work')
    this.hub.extend(this.live, remainingMs, this.#epoch)
  }

  async attach(from: TurnAttachState): Promise<TurnAgentExec | null> {
    this.#allow('turn', 'work')
    try {
      await this.hub.send(
        this.live,
        { type: 'resume', execId: from.execId, cursor: from.cursor, eventCount: from.eventCount },
        { answers: ['running'], replyMs: runnerReplyMs.resume, epoch: this.#epoch },
      )
    } catch (error) {
      // A missing or foreign exec is lost; anything else may be retried.
      if (isDomainError(error) && error.code === 'EXEC_LOST') return null
      throw error
    }
    return this.#agent()
  }

  async quiesce(): Promise<void> {
    this.#allow('turn', 'work')
    await this.hub.send(
      this.live,
      { type: 'quiesce' },
      { answers: ['quiesced'], replyMs: runnerReplyMs.quiesce, epoch: this.#epoch },
    )
  }

  /**
   * Without `baseSha` the runner captures home alone and no candidate part is accepted from it;
   * with it the patch and the new files come too (docs/plan/84-projects.md, ПР12). The agent's
   * files for the client come with either kind.
   */
  async capture(input: { home: SessionState; baseSha?: string }): Promise<CapturedTurn> {
    this.#allow('turn', 'work')
    // Refused here as the local capture refuses it, before the runner is asked.
    const home = sessionStateSchema.safeParse(input.home)
    if (!home.success) throw badRequest('Invalid snapshot session state')
    const withBase = input.baseSha !== undefined
    if (this.repository !== undefined && this.repository !== withBase)
      throw conflict(
        withBase
          ? 'Capture names a base, but the sandbox got no repository'
          : 'Capture names no base, but the sandbox got a repository',
      )
    const candidates: CandidateParts = {}
    const captured = await this.hub.send(
      this.live,
      { type: 'capture', home: home.data, ...(withBase ? { baseSha: input.baseSha } : {}) },
      { answers: ['captured'], replyMs: runnerReplyMs.capture, candidates, epoch: this.#epoch },
    )
    this.#homeBytes = captured.homeBytes
    this.#capturedRepository = withBase
    // The hub checked the uploads against the report.
    return {
      homeBytes: captured.homeBytes,
      ...(withBase
        ? { patch: candidates.patch!.bytes, untracked: candidates.untracked!.bytes }
        : {}),
      ...(candidates.outbox ? { outbox: candidates.outbox.bytes } : {}),
    }
  }

  async seal({ base, dataKey, put }: TurnSealInput): Promise<SealedTurnPart> {
    this.#allow('turn', 'work')
    if (this.#homeBytes === undefined) throw conflict('Nothing was captured to seal')
    if ((base.git !== undefined) !== this.#capturedRepository)
      throw conflict('The snapshot and the capture disagree on the repository')
    const sealed = await this.hub.send(
      this.live,
      {
        type: 'seal',
        base: snapshotSealBaseSchema.parse(base),
        sizeBytes: this.#homeBytes,
        put: presignedPutSchema.parse(wire(put)),
      },
      { answers: ['sealed'], replyMs: runnerReplyMs.seal, dataKey, epoch: this.#epoch },
    )
    return { sha256: sealed.sha256, sizeBytes: sealed.sizeBytes, iv: sealed.iv, tag: sealed.tag }
  }

  async destroy(reason: DestroyReason): Promise<void> {
    // Skipped only for the removal the runner reported for this very container.
    if (this.live.goneContainer === undefined || this.live.goneContainer !== this.live.containerId)
      await this.hub.send(
        this.live,
        { type: 'destroy', reason },
        { answers: ['destroyed'], replyMs: runnerReplyMs.destroy, epoch: this.#epoch },
      )
    this.hub.release(this.live, this.#epoch)
  }

  #agent(): TurnAgentExec {
    const stream = this.live.exec
    if (!stream) throw conflict('The runner did not start the agent')
    return new RemoteAgentExec(this.hub, this.live, stream, this.#epoch)
  }

  #allow(...purposes: Purpose[]): void {
    if (!purposes.includes(this.purpose))
      throw conflict(
        this.purpose === 'removal'
          ? 'The container was adopted only for removal'
          : 'An adopted turn re-attaches to its agent',
      )
  }
}

class RemoteAgentExec implements TurnAgentExec {
  constructor(
    private readonly hub: RunnerHub,
    private readonly live: LiveAssignment,
    private readonly stream: ExecStream,
    private readonly epoch: number,
  ) {}

  get execId(): string {
    return this.stream.execId
  }

  output(
    record: (batch: TurnOutputBatch) => Promise<void>,
    raw?: (output: TurnRawOutput) => void,
  ): Promise<void> {
    return this.stream.consume(record, raw)
  }

  wait() {
    return this.stream.wait()
  }

  /** The runner kills the exec; its output then ends with the exit report. */
  async kill(): Promise<void> {
    this.hub.post(this.live, { type: 'abort' }, this.epoch)
  }
}
