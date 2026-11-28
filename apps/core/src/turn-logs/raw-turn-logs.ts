import {
  markTurnRawLogWritten,
  openTurnRawLog,
  type OpenedTurnRawLog,
  type PrismaClient,
} from '@repo/db'
import { withTimeout, type ObjectStorage, type SecretStore, type TurnRawOutput } from '@repo/domain'

import {
  RAW_LOG_SEGMENT_BYTES,
  RawLogBuffer,
  rawLogDroppedLine,
  type RawLogDropped,
  type RawLogSegment,
} from './raw-log-lines.ts'
import { sealRawLog, storeRawLog } from './raw-log-seal.ts'

// The writer of the raw output of turns (docs/plan/101-harness-reliability.md, К2, ОН19; P12):
// what the supervisor of a turn reads from its executor is appended here as it comes, cut into
// segments of RAW_LOG_SEGMENT_BYTES, and each segment is sealed with a data key of the workspace
// and stored in raditi-logs in the background. The log is evidence for the operator, never part of
// the turn: an append never waits and never throws, a failed segment is counted and dropped, and
// close() waits a bounded time. A core that dies between segments loses the unsealed tail of the
// attempt; the next attempt (a new epoch) starts its own segments from where its output resumes.

/**
 * Segments waiting for Vault and S3 at once; past it a new one is dropped and counted, and the next
 * segment stored starts with rawLogDroppedLine (at close, a segment of that line alone).
 */
export const RAW_LOG_PENDING_SEGMENTS = 3
/** How long close() waits for the segments still being stored. */
export const RAW_LOG_CLOSE_WAIT_MS = 30_000
/** A segment's own bound on Vault, S3 and the database together. */
export const RAW_LOG_SEGMENT_TIMEOUT_MS = 60_000

export type RawLogOutcome = 'written' | 'failed' | 'dropped'

/** The attempt of a turn whose output is written. */
export interface RawTurnLogRef {
  workspaceId: string
  taskId: string
  turnNo: number
  /** The lease epoch of the attempt: segments of a recovery never meet those of the first owner. */
  epoch: number
}

export interface RawTurnLogMasks {
  /** The values of the client's variables the turn's commands got (Р13). */
  envValues: readonly string[]
  /** turnCredentials() of the attempt: masked like a value, whatever the executor refused. */
  credentials: readonly string[]
}

/** The rows of the segments (@repo/db, turn-raw-logs.ts). */
export interface RawLogRows {
  open(input: RawTurnLogRef & { seq: number }): Promise<OpenedTurnRawLog>
  markWritten(input: { id: string; sizeBytes: number }): Promise<boolean>
}

export const rawLogRowsIn = (db: Pick<PrismaClient, '$queryRaw'>): RawLogRows => ({
  open: (input) => openTurnRawLog(db, input),
  markWritten: (input) => markTurnRawLogWritten(db, input),
})

export interface RawTurnLogsDependencies {
  rows: RawLogRows
  storage: Pick<ObjectStorage, 'put'>
  secrets: Pick<SecretStore, 'transitDataKey'>
  logger: { warn(message: string): void }
  onSegment?: (outcome: RawLogOutcome) => void
  /** What a runner dropped at its report limit (TurnRawOutput `skipped`, plan 102, И5). */
  onBatchSkipped?: (skipped: { stdoutLines: number; stderrBytes: number }) => void
}

export class RawTurnLogs {
  constructor(private readonly deps: RawTurnLogsDependencies) {}

  /** The log of one attempt: append() its output, close() when its output ended. */
  open(ref: RawTurnLogRef, masks: RawTurnLogMasks): RawTurnLog {
    return new RawTurnLog(this.deps, ref, [...masks.envValues, ...masks.credentials])
  }
}

export class RawTurnLog {
  readonly #buffer: RawLogBuffer
  #seq = 0
  #pending = 0
  #chain: Promise<void> = Promise.resolve()
  #closed = false
  #dropped: RawLogDropped | null = null

  constructor(
    private readonly deps: RawTurnLogsDependencies,
    private readonly ref: RawTurnLogRef,
    values: readonly string[],
  ) {
    this.#buffer = new RawLogBuffer(values.filter((value) => value.length > 0))
  }

  /** Buffers the output; a full segment is sealed and stored in the background. Never throws. */
  append(output: TurnRawOutput): void {
    if (this.#closed) return
    try {
      if (output.stdout?.length) this.#buffer.appendStdout(output.stdout)
      if (output.stderr) this.#buffer.appendStderr(output.stderr)
      if (output.stderrCut) this.#buffer.cutStderr(output.stderrCut)
      if (output.skipped)
        this.deps.onBatchSkipped?.({
          stdoutLines: output.skipped.stdoutLines ?? 0,
          stderrBytes: output.skipped.stderrBytes ?? 0,
        })
      if (this.#buffer.bytes >= RAW_LOG_SEGMENT_BYTES) this.#flush(false)
    } catch {
      this.deps.logger.warn(`turn_raw_log_failed task=${this.ref.taskId} stage=append`)
    }
  }

  /** Stores what is left and waits for every segment, at most RAW_LOG_CLOSE_WAIT_MS. */
  async close(): Promise<void> {
    if (this.#closed) return this.#chain
    try {
      this.#flush(true)
    } catch {
      this.deps.logger.warn(`turn_raw_log_failed task=${this.ref.taskId} stage=close`)
    }
    this.#closed = true
    try {
      await withTimeout(this.#chain, RAW_LOG_CLOSE_WAIT_MS, 'Raw turn log close timeout')
    } catch {
      this.deps.logger.warn(`turn_raw_log_failed task=${this.ref.taskId} stage=close_wait`)
    }
  }

  #flush(final: boolean): void {
    let segment = this.#buffer.take(final)
    if (segment && this.#pending >= RAW_LOG_PENDING_SEGMENTS) {
      this.#drop(segment)
      segment = null
    }
    if (!segment) {
      // The last word of the attempt names what was dropped: a few bytes past the bound.
      if (!final || this.#dropped === null) return
      segment = { stdout: [], stderr: '', bytes: 0 }
    }
    if (this.#dropped !== null) {
      segment.stdout.unshift(rawLogDroppedLine(this.#dropped))
      this.#dropped = null
    }
    const seq = this.#seq++
    const truncated = this.#buffer.truncated
    this.#pending += 1
    // One segment after another: the rows keep the order of the output.
    this.#chain = this.#chain.then(async () => {
      try {
        await withTimeout(
          this.#write(seq, segment, truncated),
          RAW_LOG_SEGMENT_TIMEOUT_MS,
          'Raw turn log segment timeout',
        )
        this.deps.onSegment?.('written')
      } catch (error) {
        this.deps.onSegment?.('failed')
        const reason = error instanceof Error ? error.name : 'unknown'
        this.deps.logger.warn(
          `turn_raw_log_failed task=${this.ref.taskId} stage=write reason=${reason}`,
        )
      } finally {
        this.#pending -= 1
        segment.stdout.length = 0
      }
    })
  }

  #drop(segment: RawLogSegment): void {
    const dropped = this.#dropped ?? { segments: 0, stdoutLines: 0, bytes: 0 }
    dropped.segments += 1
    dropped.stdoutLines += segment.stdout.length
    dropped.bytes += segment.bytes
    this.#dropped = dropped
    segment.stdout.length = 0
    this.deps.onSegment?.('dropped')
    this.deps.logger.warn(`turn_raw_log_dropped task=${this.ref.taskId}`)
  }

  /**
   * The row first: whatever is stored under its prefix afterwards, the sweep finds it. Then the
   * seal (nothing written yet), the parts, the manifest, and the row is marked written.
   */
  async #write(seq: number, segment: RawLogSegment, truncated: boolean): Promise<void> {
    const { rows, storage, secrets } = this.deps
    const row = await rows.open({ ...this.ref, seq })
    const sealed = await sealRawLog(
      secrets,
      { ...this.ref, seq, logId: row.id, createdAt: row.createdAt.toISOString() },
      segment,
      truncated,
    )
    const sizeBytes = await storeRawLog(storage, row.prefix, sealed)
    await rows.markWritten({ id: row.id, sizeBytes })
  }
}
