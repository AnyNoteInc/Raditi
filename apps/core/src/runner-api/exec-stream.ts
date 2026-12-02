import {
  conflict,
  containsCredential,
  isDomainError,
  runnerLimits,
  turnOutputRejected,
  turnOutputTooLarge,
  type AgentEvent,
  type ExecCursor,
  type ExecExit,
  type TurnAttachState,
  type RunnerRawOutput,
  type TurnOutputBatch,
  type TurnRawOutput,
} from '@repo/domain'

import { RunnerApiError } from './runner-api-error.ts'

/** A report waits this long for the supervisor to start reading the output. */
const CONSUMER_WAIT_MS = 30_000

function strings(value: unknown, into: string[] = []): string[] {
  if (typeof value === 'string') into.push(value)
  else if (Array.isArray(value)) for (const item of value) strings(item, into)
  else if (value !== null && typeof value === 'object')
    for (const item of Object.values(value)) strings(item, into)
  return into
}

/** The fence of this owner is gone: the runner kills the exec and removes the container. */
function lostLease(error: unknown): boolean {
  return (
    isDomainError(error) &&
    (error.code === 'LEASE_LOST' ||
      (error.code === 'TURN_INTERRUPTED' && error.message === 'lease_lost'))
  )
}

/** One output report of a runner, as ExecStream takes it. */
export interface ExecStreamBatch {
  from: ExecCursor
  to: ExecCursor
  events: AgentEvent[]
  raw?: RunnerRawOutput
}

/**
 * The agent's output as core accepts it from a runner, in the order of the journal. A batch is
 * acknowledged only after the supervisor journaled it, and only when it starts at the journal
 * cursor: an earlier batch is a replay, a later one a gap (CURSOR_MISMATCH). Core checks the
 * event limit and the turn credentials again, whatever the runner already filtered.
 *
 * The raw output a batch or the exit carries goes to the sealed log's receiver once, when the batch
 * is accepted (a replay brings none) and just before it is journaled, as a local executor tells it
 * before it records; unmasked, like the local one — the receiver masks it (plan 101, К2).
 */
export class ExecStream {
  readonly execId: string
  #cursor: ExecCursor
  #eventCount: number
  #record: ((batch: TurnOutputBatch) => Promise<void>) | undefined
  #raw: ((output: TurnRawOutput) => void) | undefined
  /** An exit's raw tail that came before the output was read (a re-attach): told on consume. */
  #rawTail: RunnerRawOutput | undefined
  readonly #reading = Promise.withResolvers<void>()
  readonly #ended = Promise.withResolvers<void>()
  readonly #exit = Promise.withResolvers<ExecExit>()
  #chain: Promise<void> = Promise.resolve()
  #closed = false

  constructor(
    start: TurnAttachState,
    private readonly credentials: readonly string[],
    private readonly consumerWaitMs = CONSUMER_WAIT_MS,
  ) {
    this.execId = start.execId
    this.#cursor = { ...start.cursor }
    this.#eventCount = start.eventCount
    // Nobody may read a stream that fails before the supervisor attached to it.
    this.#ended.promise.catch(() => {})
  }

  get cursor(): ExecCursor {
    return { ...this.#cursor }
  }

  /** TurnAgentExec.output: resolves once the runner reported the exit after its last batch. */
  consume(
    record: (batch: TurnOutputBatch) => Promise<void>,
    raw?: (output: TurnRawOutput) => void,
  ): Promise<void> {
    if (this.#record) throw conflict('The agent output is already being read')
    this.#record = record
    this.#raw = raw
    this.#reading.resolve()
    const tail = this.#rawTail
    this.#rawTail = undefined
    this.#tell(tail)
    return this.#ended.promise
  }

  wait(): Promise<ExecExit> {
    return this.#exit.promise
  }

  /** One batch at a time: a retry that overtakes its original finds it journaled (replay). */
  deliver(batch: ExecStreamBatch): Promise<void> {
    const next = this.#chain.then(() => this.#deliver(batch))
    this.#chain = next.catch(() => {})
    return next
  }

  /** After every batch before it; later output is refused. A retried exit tells nothing again. */
  exited(exit: ExecExit, raw?: RunnerRawOutput): Promise<void> {
    const next = this.#chain.then(() => {
      if (this.#closed) return
      this.#closed = true
      if (this.#record) this.#tell(raw)
      else this.#rawTail = raw
      this.#exit.resolve(exit)
      this.#ended.resolve()
    })
    this.#chain = next
    return next
  }

  /**
   * The output fails with `error`; the agent counts as lost. `raw`: what a runner's `failed`
   * carried — read after its last accepted batch (plan 102, И5). Then the sealed log drops the
   * unfinished stderr line it holds (`ended`): the rest of that line never comes, and its start
   * may be half of a secret no mask matches. True when this call ended the stream.
   */
  fail(error: unknown, raw?: RunnerRawOutput): boolean {
    if (this.#closed) return false
    this.#closed = true
    this.#tell(raw)
    this.#tellRaw({ stderrCut: 'ended' })
    this.#ended.reject(error)
    this.#exit.resolve({ code: null, reason: 'lost' })
    return true
  }

  /** The sealed log is evidence for the operator, never a reason to refuse output. */
  #tell(raw: RunnerRawOutput | undefined): void {
    if (!raw) return
    this.#tellRaw({
      ...(raw.stdout && { stdout: raw.stdout }),
      ...(raw.stderr !== undefined && { stderr: raw.stderr }),
      ...(raw.stderrCut && { stderrCut: 'batch_limit' as const }),
      ...(raw.skipped && { skipped: { ...raw.skipped } }),
    })
  }

  #tellRaw(output: TurnRawOutput): void {
    if (!this.#raw) return
    try {
      this.#raw(output)
    } catch {
      // The receiver must not throw; if it does, the turn goes on without that part.
    }
  }

  async #deliver(batch: ExecStreamBatch) {
    const cursor = this.#cursor
    if (batch.to.stdout <= cursor.stdout && batch.to.stderr <= cursor.stderr) return
    if (this.#closed) throw RunnerApiError.of('COMMAND_CLOSED')
    if (batch.from.stdout !== cursor.stdout || batch.from.stderr !== cursor.stderr)
      throw RunnerApiError.conflict({ error: 'CURSOR_MISMATCH', expected: this.cursor })
    if (this.#eventCount + batch.events.length > runnerLimits.events) {
      this.fail(turnOutputTooLarge('Agent event limit exceeded'))
      throw RunnerApiError.of('COMMAND_CLOSED')
    }
    if (containsCredential(strings(batch.events), this.credentials)) {
      this.fail(turnOutputRejected('Agent output contains a turn credential'))
      throw RunnerApiError.of('COMMAND_CLOSED')
    }
    if (!this.#record) {
      let timer: NodeJS.Timeout | undefined
      const ready = await Promise.race([
        this.#reading.promise.then(() => true),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), this.consumerWaitMs)
        }),
      ])
      clearTimeout(timer)
      if (!ready) throw RunnerApiError.of('UNAVAILABLE')
    }
    if (this.#closed) throw RunnerApiError.of('COMMAND_CLOSED')
    this.#tell(batch.raw)
    try {
      await this.#record!({ from: { ...batch.from }, to: { ...batch.to }, events: batch.events })
    } catch (error) {
      this.fail(error)
      throw lostLease(error)
        ? RunnerApiError.conflict({ error: 'LEASE_LOST' })
        : RunnerApiError.of('COMMAND_CLOSED')
    }
    this.#cursor = { ...batch.to }
    this.#eventCount += batch.events.length
  }
}
