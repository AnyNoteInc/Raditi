import { setTimeout as sleep } from 'node:timers/promises'

import { Logger } from '@nestjs/common'
import {
  conflict,
  DomainError,
  envValueForms,
  isCoreStopping,
  isDomainError,
  isSnapshotCredential,
  leaseLost,
  MAX_PRESIGN_TTL_MS,
  snapshotSaveWroteNothing,
  TURN_PUBLICATION_GRACE_MS,
  memoryPassEvidence,
  turnSnapshotPrefix,
  withTimeout,
  type AgentDriver,
  type AgentEvent,
  type DestroyReason,
  type ExecExit,
  type MemoryPassEvidence,
  type PreparedRun,
  type SiteLeaseGrant,
  type SiteLeaseStore,
  type SnapshotManifest,
  type SnapshotMetadata,
  type SnapshotReference,
  type TurnAgentExec,
  type TurnRawOutput,
  type TurnAssignment,
  type TurnAssignmentOutcome,
  type TurnAssignmentStore,
  type TurnCredentialRef,
  type TurnCredentialSource,
  type TurnEvidence,
  type TurnExecution,
  type TurnJournal,
  type TurnPhase,
  type TurnPlan,
  type TurnRestoreSource,
  type TurnResult,
} from '@repo/domain'
import { emptyUntrackedArchive, packOutbox, readOutboxArchive } from '@repo/snapshots'

import type {
  LoadedSnapshot,
  SealedElsewhere,
  SnapshotParts,
} from '../sessions/snapshot.service.ts'
import type { RawTurnLogMasks, RawTurnLogRef } from '../turn-logs/raw-turn-logs.ts'
import { holdForRecovery, type LeaseGuard } from './lease-guard.ts'
import { maskTurnEvents } from './turn-events-mask.ts'
import { textRefusal } from './text-refusal.ts'
import { readTurnResult } from './turn-result.ts'
import {
  gitNotConfigured,
  publicationOf,
  publicationRefusalOf,
  type PublicationRefusal,
  type TurnPublication,
  type TurnRepositoryWorkspace,
} from './turn-repository.ts'

export interface TurnSnapshotStore {
  load(reference: SnapshotReference): Promise<LoadedSnapshot>
  /** The checkpoint a turn starts from, for the executor: presigned GETs of its parts that live `ttlMs`. */
  restoreSource(reference: SnapshotReference, ttlMs: number): Promise<TurnRestoreSource>
  /** An aborted `signal` must stop any S3 write that has not started yet (see SnapshotService). */
  save(
    metadata: SnapshotMetadata,
    parts: SnapshotParts<SealedElsewhere>,
    signal: AbortSignal,
  ): Promise<SnapshotManifest>
}

export interface TurnAttemptDependencies {
  leases: SiteLeaseStore
  /** Where the turn is held for recovery: its plan without credentials, epochs and deadline. */
  assignments: TurnAssignmentStore
  snapshots: TurnSnapshotStore
  journal: TurnJournal
  credentials: TurnCredentialSource
  /**
   * The trusted git of the repositories of projects (docs/plan/84-projects.md, ПР12); absent or
   * null while it is not configured — a turn without a repository runs all the same, one with a
   * repository is refused (gitNotConfigured).
   */
  repository?: TurnRepositoryWorkspace | null
  /**
   * The sealed raw log of each attempt in raditi-logs (docs/plan/101-harness-reliability.md, К2,
   * ОН19); absent — none is written. Its appends never wait and never throw.
   */
  rawLogs?: TurnRawLogs | null
  logger?: { warn(message: string): void }
}

/**
 * The raw logs of attempts: what the attempt needs of RawTurnLogs (turn-logs/raw-turn-logs.ts),
 * typed by it so that the two never part.
 */
export interface TurnRawLogs {
  open(
    ref: RawTurnLogRef,
    masks: RawTurnLogMasks,
  ): { append(output: TurnRawOutput): void; close(): Promise<void> }
}

/** What a turn with a repository left (docs/plan/84-projects.md, ПР12, §4.3, step 8). */
export interface TurnRepositoryOutcome {
  baseSha: string
  /** The commit published under the chat's ref; null — nothing was published. */
  headSha: string | null
  /** The patch of the published commit against `baseSha`; empty when nothing was published. */
  patch: Uint8Array
  /** Changed paths of the build (CI files, `.gitmodules`): marked for the card of ПР16. */
  buildPaths: string[]
  /** Why the changes were not kept, when they were not; absent — kept, or there were none. */
  refusal?: PublicationRefusal
}

export interface CompletedTurn {
  result: TurnResult
  /** With `git` exactly when the turn has a repository. */
  manifest: SnapshotManifest
  /** The changes of a turn with a repository; absent for a turn without one. */
  repository?: TurnRepositoryOutcome
  /**
   * The files the agent left for the client (docs/plan/66-chat-visuals.md, В8), checked here
   * against the turn's credentials and the values of its variables; absent when there were none
   * or the check dropped them. Never a part of the snapshot.
   */
  outbox?: Uint8Array
  /**
   * Whether a text holds a key of this turn or a value of the client's variables (docs/plan/69-
   * pages.md, Ст19): the end of the turn checks the sections of documents by it. A closure over
   * what the attempt holds in memory — the values its commands got and those the workspace holds
   * now — : the values never leave it. null — Vault did not answer: the
   * sections wait unchecked for the next end of a turn.
   */
  refusesText: ((text: string) => 'turn_key' | 'client_value' | null) | null
  /**
   * What the turn took in from outside, by its events (docs/plan/84-projects.md, ПР18): whether a
   * note of memory it reserved may be active at once. Absent — not known: counted as outside.
   */
  evidence?: MemoryPassEvidence
}

export interface TurnAttemptInit {
  lease: SiteLeaseGrant
  guard: LeaseGuard
  plan: TurnPlan
  /** None for recovery that only removes a given-up turn's container. */
  driver?: AgentDriver
  /** The last sequence the turn's journal holds: a recovered owner continues after it. */
  sequence?: number
  /** Every entry of a recovered owner names the epoch it took the turn over from. */
  recoveredFromEpoch?: number
  /** The step the journal ended with, for a recovered owner. */
  phase?: TurnPhase
}

/** A presigned URL never outlives the lease that allowed it (spec §14). */
const presignTtlMs = (guard: LeaseGuard) => Math.min(MAX_PRESIGN_TTL_MS, guard.leaseRemainingMs)

/** What a turn's capture leaves for its checkpoint: its home, with a repository its candidate. */
interface Captured {
  homeBytes: number
  /** The agent's files for the client as the executor took them: untrusted. */
  outbox?: Uint8Array
  /** A candidate that passed every check, published after `checkpointed`. */
  publication?: TurnPublication
  git?: NonNullable<SnapshotMetadata['git']>
  repository?: TurnRepositoryOutcome
}

/**
 * One owner's run of a turn under one fence: the supervisor's from the lease on, recovery's from
 * the epoch it took the turn over with. It journals every step, runs the agent's output, capture,
 * and checkpoint, and when the turn ends removes its container, then releases the lease or holds
 * it for recovery when S3 may have been written. A turn given up while its
 * prepare was out and without proof that no container is left is vacating: the lease is neither
 * released nor held until that proof comes, and otherwise expires by itself (spec §8).
 */
export class TurnAttempt {
  execution: TurnExecution | undefined
  execId: string | undefined
  /** Finished with the turn's outcome once its container is gone; a held turn stays assigned. */
  assignment: TurnAssignment | undefined
  /** Issuance identity: recovery keeps the first epoch even after taking the lease over. */
  credentialRef: TurnCredentialRef | undefined
  /** turnCredentials() of the run: no text the turn leaves may contain one. */
  credentials: readonly string[] = []
  /**
   * The values of the client's variables the run's commands got (plan 53, Р13, `runEnvValues`):
   * masked in its events, refused in its texts.
   */
  envValues: readonly string[] = []
  #abandoned = false
  #destroyed = false
  #checkpointStarted = false
  #publishStarted = false
  #publication: TurnPublication | undefined
  #completed = false
  #sequence: number
  #lastPhase: TurnPhase
  #reason: TurnEvidence['reason'] = 'run_failed'
  #outcome: TurnAssignmentOutcome = 'failed'
  /** How the agent's exec ended when it did not finish successfully: journaled with `failed`. */
  #exit: ExecExit | undefined
  /** A container of the prepare may exist from now on. */
  #dispatched = false
  /** Proof that the prepare left no container and never will. */
  #vacated = false
  /** Given up while the prepare was out and without that proof. */
  #vacating = false
  /** A late container could not be removed: the site is held for recovery. */
  #heldByAttempt = false
  #ended = false
  /** Settles, never rejects, once the vacating entry was journaled or finally refused. */
  #vacatingRecorded: Promise<void> = Promise.resolve()
  #revocation: Promise<void> | undefined
  readonly #logger: { warn(message: string): void }

  constructor(
    private readonly deps: TurnAttemptDependencies,
    private readonly init: TurnAttemptInit,
  ) {
    this.#sequence = init.sequence ?? 0
    this.#lastPhase = init.phase ?? 'leased'
    this.#logger = deps.logger ?? new Logger('TurnAttempt')
  }

  /** Cleanup continues after five seconds; the durable core sweeper retries the revoke. */
  #revoke(): Promise<void> {
    if (!this.credentialRef) return Promise.resolve()
    return (this.#revocation ??= (async () => {
      try {
        await withTimeout(
          this.deps.credentials.revoke(this.credentialRef!),
          5_000,
          'Turn credential revocation timed out',
        )
      } catch {
        this.#logger.warn('llm_turn_credentials_revoke_failed')
      }
    })())
  }

  /**
   * As #revoke, unless recovery took the turn over under a newer epoch: the credentials are that
   * owner's then, and serve the agent it resumed. TurnCredentialSource.revoke names no epoch, so
   * the lease is read right before it; every other write of an owner that gives its turn up is
   * fenced by its own statement. A vacating turn revokes at once: its agent never started, and
   * recovery only removes what is left of it.
   */
  async #revokeOwned(): Promise<void> {
    if (await this.#superseded()) return
    await this.#revoke()
  }

  async record(phase: TurnPhase, extra: Partial<TurnEvidence> = {}): Promise<void> {
    const { lease, plan, recoveredFromEpoch } = this.init
    const labels = plan.sandbox.labels
    this.#lastPhase = phase
    await this.deps.journal.record({
      fence: lease,
      sessionId: labels.sessionId,
      turn: labels.turn,
      sequence: ++this.#sequence,
      phase,
      ...(this.execution ? { containerId: this.execution.containerId } : {}),
      ...(this.execId ? { execId: this.execId } : {}),
      committedAt: plan.committedAt,
      ...(this.#checkpointStarted
        ? { snapshotPrefix: turnSnapshotPrefix(labels.sessionId, labels.turn) }
        : {}),
      ...(recoveredFromEpoch ? { recoveredFromEpoch } : {}),
      ...extra,
    })
  }

  /** The executor handed the prepare out: from now on a container of it may exist. */
  dispatched(): void {
    this.#dispatched = true
  }

  /** The executor proved the prepare left no container: a vacating turn ends now. */
  vacated(): void {
    this.#vacated = true
    if (this.#vacating && !this.#heldByAttempt) void this.#endVacating()
  }

  /** The executor reports the container: from now on this attempt removes it. */
  async created(execution: TurnExecution): Promise<void> {
    if (this.#abandoned) {
      await this.#removeLate(execution)
      throw new DomainError('TURN_INTERRUPTED', this.init.guard.reason, 409)
    }
    this.execution = execution
    await this.init.guard.assertFence()
    await this.record('created')
    // A runner's container is recorded by the runner API when the runner reports it; core's own
    // is recorded here.
    if (this.assignment?.executor === 'local')
      await this.deps.assignments.recordContainer({
        id: this.assignment.id,
        epoch: this.init.lease.epoch,
        containerId: execution.containerId,
      })
  }

  /** The turn was given up while its container was being created: remove it now. */
  async #removeLate(execution: TurnExecution): Promise<void> {
    const { containerId } = execution
    if (this.#vacating) {
      // After the first vacating entry, or replay would end on one without the container.
      await this.#vacatingRecorded
      await this.record('vacating', { reason: this.#reason, containerId }).catch(() => {})
    }
    try {
      await execution.destroy(this.#destroyReason())
    } catch {
      // Recovery took the turn over under a newer epoch: the container is its to remove.
      if (await this.#superseded()) return
      this.#heldByAttempt = true
      await this.#revoke()
      await holdForRecovery(this.deps.leases, this.init.lease, this.#lastPhase)
      await this.record('recovery', { reason: 'destroy_failed', containerId }).catch(() => {})
      return
    }
    this.#vacated = true
    if (this.#vacating) await this.#endVacating()
  }

  async #superseded(): Promise<boolean> {
    const { lease } = this.init
    const now = await this.deps.leases.inspect(lease.siteId).catch(() => null)
    return now !== null && now.taskId === lease.taskId && now.epoch > lease.epoch
  }

  /**
   * The proof came: `failed`, then the site is released and the assignment finished. Never while
   * the site is held at this epoch: recovery took the turn and finishes it, so its takeover never
   * loses to this attempt's finish.
   */
  async #endVacating(): Promise<void> {
    if (this.#ended || this.#heldByAttempt) return
    this.#ended = true
    const { lease } = this.init
    await this.#vacatingRecorded
    await this.record('failed', { reason: this.#reason, outcome: 'failed' }).catch(() => {})
    await this.#revoke()
    const released = await this.deps.leases.release(lease).catch(() => false)
    if (!released) {
      const now = await this.deps.leases.inspect(lease.siteId).catch(() => null)
      if (!now || (now.heldForOperator && now.epoch === lease.epoch)) return
    }
    if (this.assignment)
      await this.deps.assignments
        .finish({ id: this.assignment.id, epoch: lease.epoch, outcome: 'failed' })
        .catch(() => false)
  }

  /**
   * Journals the agent's output until it exits successfully. `journaled` are its events recorded
   * before a restart: the result and the failure check span both.
   */
  async follow(agent: TurnAgentExec, journaled: readonly AgentEvent[] = []): Promise<AgentEvent[]> {
    const { guard, plan, lease } = this.init
    const kill = () => {
      void agent.kill().catch(() => {})
    }
    guard.signal.addEventListener('abort', kill, { once: true })
    const events = [...journaled]
    // The operator's sealed log of this attempt (plan 101, К2): a recovery epoch writes its own.
    const labels = plan.sandbox.labels
    const rawLog = this.deps.rawLogs?.open(
      {
        workspaceId: labels.workspaceId,
        taskId: labels.taskId,
        turnNo: labels.turn,
        epoch: lease.epoch,
      },
      { envValues: this.envValues, credentials: this.credentials },
    )
    try {
      const [exit] = await guard.interruptible(
        Promise.all([
          agent.wait(),
          agent.output(
            async (batch) => {
              // Like the periodic probe: only an explicit loss stops the agent here, a read
              // error just warns. The journal INSERT below is fenced by itself.
              await guard.checkFence()
              // Operational evidence, never shown verbatim: a `failed` event's reason is raw
              // CLI/provider text; the chat shows a Russian text chosen by the event type.
              const masked = maskTurnEvents(batch.events, this.envValues)
              await this.record('output', {
                cursor: batch.to,
                ...(masked.length ? { events: masked } : {}),
              })
              events.push(...masked)
            },
            rawLog ? (output) => rawLog.append(output) : undefined,
          ),
        ]),
      )
      if (
        exit.reason !== 'exited' ||
        exit.code !== 0 ||
        events.some((event) => event.type === 'failed')
      ) {
        this.#exit = exit
        throw new DomainError(
          'TURN_EXEC_FAILED',
          'The agent process did not finish successfully',
          502,
        )
      }
    } catch (error) {
      await agent.kill().catch(() => {})
      throw error
    } finally {
      guard.signal.removeEventListener('abort', kill)
      // Never awaited: the turn does not wait for its log (close() is bounded and never throws).
      void rawLog?.close()
    }
    return events
  }

  /**
   * Quiesce, capture, checkpoint and removal of a turn whose agent finished. `run` is the
   * driver's run of the turn; its session state names the home to save. A turn without a
   * repository saves it as a checkpoint without `git` and completes once its container is removed.
   * One with a repository (docs/plan/84-projects.md, ПР12) prepares its publication before the
   * snapshot — the snapshot keeps the candidate's `headSha` and patch — and publishes it into the
   * mirror after `checkpointed`; changes the checks refuse are not published, and the turn
   * completes all the same with the reason.
   */
  async complete(events: readonly AgentEvent[], run: PreparedRun): Promise<CompletedTurn> {
    const { guard, plan, driver, lease } = this.init
    const { snapshots } = this.deps
    const labels = plan.sandbox.labels
    const ready = this.execution
    if (!ready) throw conflict('The turn has no container')
    if (!driver) throw conflict('The turn has no driver')
    await guard.assertFence()
    await ready.quiesce()
    await this.record('quiesced')
    const result = readTurnResult(driver, events, plan.input.action, {
      prose: !plan.repository,
    })
    for (const event of events) {
      if (event.type === 'started' && event.nativeSessionId)
        run.context.nativeSessionId = event.nativeSessionId
    }
    const home = driver.sessionState(run)
    // Checked before the agent's work is captured: without git nothing of it could be published.
    const git = this.deps.repository
    if (plan.repository && !git) throw gitNotConfigured()
    const published =
      plan.repository && git
        ? await this.#candidate(ready, home, plan.repository, git)
        : await this.#homeOnly(ready, home)
    const outbox = published.outbox ? await this.#checkedOutbox(published.outbox) : undefined
    await guard.assertFence()
    await this.record('checkpointing')
    this.#checkpointStarted = true
    // Sealed where the archive stayed.
    const sealedHome: SealedElsewhere = {
      sizeBytes: published.homeBytes,
      ttlMs: () => presignTtlMs(guard),
      // The PUT and the data key leave core only while this owner still holds the site.
      seal: async (input) => {
        await guard.assertFence()
        return ready.seal({
          ...input,
          dataKey: async () => {
            await guard.assertFence()
            return input.dataKey()
          },
        })
      },
    }
    const metadata: SnapshotMetadata = {
      workspaceId: labels.workspaceId,
      sessionId: labels.sessionId,
      turn: labels.turn,
      image: plan.sandbox.image,
      driver: {
        id: driver.id,
        version: plan.driverVersion,
        ...(run.context.nativeSessionId ? { nativeSessionId: run.context.nativeSessionId } : {}),
      },
      home,
      ...(published.git ? { git: published.git } : {}),
    }
    // With a repository the snapshot keeps the patch of the candidate and no new files — they
    // belong to its commit now —, or empty parts when nothing was published.
    const saving = snapshots.save(
      metadata,
      plan.repository
        ? {
            home: sealedHome,
            patch: published.publication?.patch ?? new Uint8Array(),
            untracked: emptyUntrackedArchive(),
          }
        : { home: sealedHome },
      // Stops a save still pending on Vault from writing after the attempt gave up on it.
      guard.signal,
    )
    const manifest = await guard.interruptible(saving).catch(async (error: unknown) => {
      let outcome = error
      if (guard.signal.aborted) {
        // The save got the abort too: before its reservation it gives up without writing.
        // Wait for that answer while the lease lasts; a write or no answer keeps the hold.
        const waitMs = Math.min(TURN_PUBLICATION_GRACE_MS, guard.leaseRemainingMs)
        outcome = await withTimeout(saving, waitMs, 'Interrupted snapshot save is pending').then(
          () => 'written',
          (late: unknown) => late,
        )
      }
      // Nothing reached storage: an ordinary failed turn, the site needs no recovery.
      if (snapshotSaveWroteNothing(outcome)) this.#checkpointStarted = false
      throw error
    })
    await guard.assertFence()
    await this.record('checkpointed', {
      snapshotPrefix: turnSnapshotPrefix(labels.sessionId, labels.turn),
    })
    await this.#destroy(true)
    await this.record('destroyed')
    await this.#revoke()
    if (published.publication) {
      await guard.assertFence()
      await this.record('publishing')
      this.#publishStarted = true
      const publication = published.publication
      await guard.interruptible(publication.publish(() => guard.assertFence()))
    }
    await guard.assertFence()
    await this.record('completed', { result })
    if (!(await this.deps.leases.release(lease)))
      throw leaseLost('Lease was lost before turn completion')
    this.#completed = true
    const refusesText = await this.#refusedValues().then(
      (values) => textRefusal(this.credentials, values),
      () => null,
    )
    return {
      result,
      manifest,
      refusesText,
      evidence: memoryPassEvidence(events),
      ...(outbox ? { outbox } : {}),
      ...(published.repository ? { repository: published.repository } : {}),
    }
  }

  /**
   * The outbox read again by core before it may reach the chat: an archive the checks refuse is
   * dropped whole, with a line in the log, and the turn goes on (docs/plan/66, В8). What is left
   * in its place says the files were refused, so that the client is told they did not come.
   */
  async #checkedOutbox(outbox: Uint8Array): Promise<Uint8Array | undefined> {
    const labels = this.init.plan.sandbox.labels
    try {
      await readOutboxArchive(outbox, {
        refused: [...this.credentials, ...envValueForms(this.envValues)],
      })
      return outbox
    } catch (error) {
      const reason = isDomainError(error) ? error.code : 'unknown'
      this.#logger.warn(
        `turn_outbox_dropped task=${labels.taskId} turn=${labels.turn} reason=${reason}`,
      )
      return packOutbox([], { refused: true }).catch(() => undefined)
    }
  }

  /**
   * The candidate of a turn with a repository (ПР12): the patch against the root commit the
   * sandbox holds, checked and committed by the trusted git on the real base. Changes the checks
   * refuse — a secret, a value of a variable, a turn key, a hidden file, `.git`, a link, too large
   * — are not published: the snapshot names the base as its head, and the turn goes on to its
   * answer with the reason. A failure of the platform fails the turn.
   */
  async #candidate(
    ready: TurnExecution,
    home: Parameters<TurnExecution['capture']>[0]['home'],
    repository: NonNullable<TurnPlan['repository']>,
    git: TurnRepositoryWorkspace,
  ): Promise<Captured> {
    const { guard, plan } = this.init
    await guard.assertFence()
    const captured = await ready.capture({ home, baseSha: repository.sandboxBaseSha })
    if (!captured.patch || !captured.untracked)
      throw conflict('The capture of a turn with a repository has no candidate parts')
    const outbox = captured.outbox
    const refusedValues = await this.#refusedValues()
    await guard.assertFence()
    const snapshotGit = (headSha: string, published: boolean) => ({
      provider: repository.provider,
      branch: repository.branch,
      baseSha: repository.baseSha,
      sandboxBaseSha: repository.sandboxBaseSha,
      headSha,
      // Recovery rebuilds and publishes a candidate only when the snapshot names its publication.
      ...(published
        ? { publication: { taskId: plan.context.taskId, committedAt: plan.committedAt } }
        : {}),
    })
    const unpublished = (refusal?: PublicationRefusal): Captured => ({
      homeBytes: captured.homeBytes,
      ...(outbox ? { outbox } : {}),
      git: snapshotGit(repository.baseSha, false),
      repository: {
        baseSha: repository.baseSha,
        headSha: null,
        patch: new Uint8Array(),
        buildPaths: [],
        ...(refusal ? { refusal } : {}),
      },
    })
    let publication: TurnPublication
    try {
      publication = await guard.interruptibleResource(
        git.preparePublication({
          ...publicationOf(plan),
          patch: captured.patch,
          untracked: captured.untracked,
          credentials: this.credentials,
          ...(refusedValues.length ? { refusedValues } : {}),
          hiddenPaths: repository.hiddenPaths,
        }),
        (late) => late.dispose(),
      )
    } catch (error) {
      const refusal = publicationRefusalOf(error)
      if (refusal === null || guard.signal.aborted) throw error
      this.#logger.warn(
        `turn_publication_refused task=${plan.context.taskId} turn=${plan.context.turn} reason=${refusal}`,
      )
      return unpublished(refusal)
    }
    // Nothing changed: no commit goes into the mirror, the chat stays where it was.
    if (publication.patch.byteLength === 0) {
      await publication.dispose().catch(() => {})
      return unpublished()
    }
    this.#publication = publication
    return {
      homeBytes: captured.homeBytes,
      ...(outbox ? { outbox } : {}),
      publication,
      git: snapshotGit(publication.headSha, true),
      repository: {
        baseSha: publication.baseSha,
        headSha: publication.headSha,
        patch: publication.patch,
        buildPaths: publication.buildPaths,
      },
    }
  }

  /** The turn's home alone: the executor reads no working directory. */
  async #homeOnly(
    ready: TurnExecution,
    home: Parameters<TurnExecution['capture']>[0]['home'],
  ): Promise<Captured> {
    await this.init.guard.assertFence()
    const captured = await ready.capture({ home })
    return {
      homeBytes: captured.homeBytes,
      ...(captured.outbox ? { outbox: captured.outbox } : {}),
    }
  }

  /**
   * What a text of the turn must not hold, while it runs (docs/plan/74, Д2): its keys and the
   * values of the client's variables — the same check its end makes, for the sections of documents
   * the client sees a moment after the agent wrote them. Rejects when Vault does not answer.
   */
  async liveRefusal(): Promise<(text: string) => 'turn_key' | 'client_value' | null> {
    return textRefusal(this.credentials, await this.#refusedValues())
  }

  /**
   * The values a text of the turn must not hold (plan 53, Р13): the ones the turn's commands got
   * and the ones the workspace's variables hold now — the client may change one while the turn
   * runs. Vault that does not answer fails the check.
   */
  async #refusedValues(): Promise<string[]> {
    const { guard } = this.init
    const current =
      this.credentialRef && this.deps.credentials.siteValues
        ? await guard.interruptible(this.deps.credentials.siteValues(this.credentialRef))
        : []
    return [...new Set([...this.envValues, ...current])]
  }

  /** Why the turn failed, from where it stopped. */
  failed(error: unknown): void {
    const { guard } = this.init
    // The exec's own limit is the turn's deadline less the finalize reserve: the runner (or the
    // local executor) ends it before the guard's timer, and the turn ran out of time all the same.
    this.#reason = guard.signal.aborted
      ? guard.reason
      : this.#exit?.reason === 'timeout'
        ? 'timeout'
        : this.#publishStarted
          ? 'publication_ambiguous'
          : this.#checkpointStarted
            ? 'snapshot_ambiguous'
            : isSnapshotCredential(error)
              ? 'snapshot_credential'
              : isDomainError(error) && error.code === 'LEASE_LOST'
                ? 'lease_lost'
                : 'run_failed'
  }

  /**
   * Recovery gives the turn up: it ends as `lost`, never billed (P12), or as `failed` when its
   * owner gave it up first (vacating).
   */
  giveUp(
    reason: NonNullable<TurnEvidence['reason']>,
    outcome: TurnAssignmentOutcome = 'lost',
  ): void {
    this.#reason = reason
    this.#outcome = outcome
  }

  /**
   * Removes the container (and, unless the turn completed, whatever `alsoRemove` removes), then
   * releases the lease, or holds it when a removal failed or S3 may have been written.
   * Without its last journal entry the site stays held only in the latter cases; a failed
   * release expires by its TTL. A turn whose prepare is out without a container reported is
   * vacating: nothing is released or finished until vacated() or a late container's removal.
   * When core stops before any checkpoint and after the turn's container was reported, the turn
   * is left as it is to the next core: `held` without a hold or a journal entry. Without a
   * container it settles like any other failure: released at once when the prepare was not
   * dispatched, vacating when it was, and the next core then closes the turn as `failed`.
   */
  async settle(
    alsoRemove?: () => Promise<void>,
  ): Promise<'completed' | 'released' | 'held' | 'vacating'> {
    const { lease, guard } = this.init
    // A container the executor reports from now on is removed by the `created` hook.
    this.#abandoned = true
    let recovery = this.#checkpointStarted && !this.#completed
    // Decided before any await, so that a late `created` or vacated() sees the same answer.
    if (!this.#completed && !recovery && !this.execution && this.#dispatched && !this.#vacated) {
      this.#vacating = true
      this.#vacatingRecorded = this.#recordVacating()
      guard.close()
      // Journaled before the supervisor leaves LiveTurns: a recovery pass of this process must
      // replay it, or it would close the turn `lost` instead of `failed`.
      await this.#vacatingRecorded
      await this.#revoke()
      return 'vacating'
    }
    try {
      await this.#destroy()
      if (!this.#completed) await alsoRemove?.()
    } catch (error) {
      if (isCoreStopping(error) && !recovery && !this.#completed) {
        // The runner keeps the turn: the journal stays on its last step and the lease on its
        // epoch, so the next core's recovery resumes the agent or removes the container.
        guard.close()
        await this.#publication?.dispose().catch(() => {})
        return 'held'
      }
      recovery = true
      this.#reason = 'destroy_failed'
    }
    if (!this.#completed) {
      await this.#revokeOwned()
      if (recovery) await holdForRecovery(this.deps.leases, lease, this.#lastPhase)
      await this.record(
        recovery ? 'recovery' : 'failed',
        recovery
          ? { reason: this.#reason }
          : {
              reason: this.#reason,
              outcome: this.#outcome === 'lost' ? 'lost' : 'failed',
              ...(this.#exit ? { exit: this.#exit } : {}),
            },
      ).catch(() => {})
      if (!recovery) await this.deps.leases.release(lease).catch(() => false)
    }
    // A held turn stays assigned for recovery; a failed update is left to it as well.
    if (this.assignment && (this.#completed || !recovery))
      await this.deps.assignments
        .finish({
          id: this.assignment.id,
          epoch: lease.epoch,
          outcome: this.#completed ? 'completed' : this.#outcome,
        })
        .catch(() => false)
    guard.close()
    await this.#publication?.dispose().catch(() => {})
    return this.#completed ? 'completed' : recovery ? 'held' : 'released'
  }

  /**
   * The vacating entry, tried again while the database refuses it and the lease lasts (spec §8):
   * by then recovery would close the turn anyway. A domain refusal (another owner has the site)
   * is final.
   */
  async #recordVacating(): Promise<void> {
    const { guard } = this.init
    for (let delayMs = 100; ; delayMs = Math.min(delayMs * 2, 5_000)) {
      try {
        return await this.record('vacating', { reason: this.#reason })
      } catch (error) {
        if (isDomainError(error) || guard.leaseRemainingMs <= delayMs) return
        await sleep(delayMs)
      }
    }
  }

  #destroyReason(checkpointComplete = false): DestroyReason {
    const { guard } = this.init
    return guard.signal.aborted
      ? guard.reason === 'timeout'
        ? 'timeout'
        : 'cancelled'
      : checkpointComplete
        ? 'completed'
        : 'failed'
  }

  async #destroy(checkpointComplete = false): Promise<void> {
    if (!this.execution || this.#destroyed) return
    await this.execution.destroy(this.#destroyReason(checkpointComplete))
    this.#destroyed = true
  }
}
