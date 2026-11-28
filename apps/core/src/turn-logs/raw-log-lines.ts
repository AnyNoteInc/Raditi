import { Buffer } from 'node:buffer'

import { isRawDraftLine, maskEnvValues, maskEnvValuesDeep } from '@repo/domain'

// What of the raw output of a turn's CLI goes to raditi-logs (docs/plan/101-harness-reliability.md,
// К2, ОН19): every stdout line but the wrapper's `raditi_draft` rows (the text the client watched
// grow, repeated in the finished events), and stderr as its own part. Each line is masked as the
// events are (plan 53, Р13): the values of the client's variables of the turn and the turn's own
// credentials become ENV_VALUE_MASK, a JSON line string by string — the logs never hold one.

/** What one line may keep: the parsers read no more of it either (readTurnOutput). */
export const RAW_LOG_LINE_BYTES = 256 * 1024
/** Plain bytes of a segment: past it the segment is sealed and stored while the turn goes on. */
export const RAW_LOG_SEGMENT_BYTES = 4 * 1024 * 1024
/** Plain bytes of one attempt: the executor stops a turn at 32 MiB of output anyway. */
export const RAW_LOG_ATTEMPT_BYTES = 40 * 1024 * 1024

/** In place of a stdout line longer than RAW_LOG_LINE_BYTES: JSON, so the part stays JSONL. */
export const rawLogSkippedLine = (bytes: number): string =>
  JSON.stringify({ type: 'raditi_raw_log', skipped: 'line_too_long', bytes })
/**
 * The first stdout line of the next segment stored after segments were dropped (the queue of the
 * writer was full): what is missing, so a reader never takes the log for whole.
 */
export const rawLogDroppedLine = (dropped: RawLogDropped): string =>
  JSON.stringify({ type: 'raditi_raw_log', skipped: 'segments_dropped', ...dropped })
export interface RawLogDropped {
  segments: number
  stdoutLines: number
  bytes: number
}
/** The last line of a part whose attempt reached RAW_LOG_ATTEMPT_BYTES. */
export const RAW_LOG_TRUNCATED_LINE = JSON.stringify({ type: 'raditi_raw_log', truncated: true })
export const RAW_LOG_TRUNCATED_TEXT = '\n[raditi: raw log truncated]\n'
/**
 * In place of a stderr line longer than RAW_LOG_LINE_BYTES. The line is dropped, not cut: stderr is
 * masked by whole lines, and a cut could keep half of a value no mask matches.
 */
export const RAW_LOG_STDERR_SKIPPED_TEXT = '\n[raditi: raw stderr line skipped: too long]\n'

/**
 * Where a runner dropped stderr at its report limit (runnerRawOutputSchema `stderrCut`,
 * docs/plan/102-harness-eval.md, И5): the unfinished line held here is discarded, not flushed.
 */
export const RAW_LOG_STDERR_BATCH_CUT_TEXT = '\n[raditi: raw stderr skipped: batch limit]\n'
/** In place of an unfinished stderr line held when the output ended without a clean exit. */
export const RAW_LOG_STDERR_ENDED_TEXT = '\n[raditi: raw stderr line skipped: output ended]\n'

const utf8 = (text: string) => Buffer.byteLength(text, 'utf8')

/** A wrapper's draft row: `{"type":"raditi_draft", …}` and nothing else (the runner drops the same). */
export const isDraftLine = isRawDraftLine

/**
 * A line with every value masked: JSON string by string (a value with a quote in it may spell the
 * line's own syntax), any other line as text. Like maskOutputLine of @repo/local-turns, but the
 * values here are the client's variables and the turn credentials both.
 */
export function maskRawLine(line: string, values: readonly string[]): string {
  if (values.length === 0) return line
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return maskEnvValues(line, values)
  }
  return JSON.stringify(maskEnvValuesDeep(parsed, values))
}

/** What a stdout line becomes in the log: null — not kept (a draft). */
export function rawStdoutLine(line: string, values: readonly string[]): string | null {
  const bytes = utf8(line)
  if (bytes > RAW_LOG_LINE_BYTES) return rawLogSkippedLine(bytes)
  if (isDraftLine(line)) return null
  return maskRawLine(line, values)
}

/** One segment as it stands: masked stdout lines and masked stderr text. */
export interface RawLogSegment {
  stdout: string[]
  stderr: string
  /** Plain UTF-8 bytes of both parts. */
  bytes: number
}

/**
 * The output of one attempt of a turn, cut into segments. stderr is masked by whole lines too: a
 * value split between two chunks would be missed, so its unfinished tail waits for its newline
 * (or the end of the attempt). Nothing here throws on the agent's output.
 */
export class RawLogBuffer {
  #stdout: string[] = []
  #stderr = ''
  #stderrTail = ''
  /** A too long stderr line was dropped: the rest of it, up to its newline, is dropped too. */
  #stderrSkipping = false
  #bytes = 0
  #total = 0
  #truncated = false

  constructor(private readonly values: readonly string[]) {}

  get truncated(): boolean {
    return this.#truncated
  }

  /** Plain bytes buffered for the current segment. */
  get bytes(): number {
    return this.#bytes
  }

  appendStdout(lines: readonly string[]): void {
    for (const line of lines) {
      if (this.#truncated) return
      const kept = rawStdoutLine(line, this.values)
      if (kept === null) continue
      if (!this.#admit(utf8(kept) + 1)) {
        this.#stdout.push(RAW_LOG_TRUNCATED_LINE)
        return
      }
      this.#stdout.push(kept)
    }
  }

  appendStderr(text: string): void {
    if (this.#truncated || text.length === 0) return
    let joined = this.#stderrTail + text
    if (this.#stderrSkipping) {
      const end = joined.indexOf('\n')
      if (end < 0) return
      this.#stderrSkipping = false
      joined = joined.slice(end + 1)
    }
    const newline = joined.lastIndexOf('\n')
    if (newline < 0) {
      // A line without an end waits whole up to the limit of a line; past it the line is dropped.
      if (utf8(joined) <= RAW_LOG_LINE_BYTES) {
        this.#stderrTail = joined
        return
      }
      this.#stderrTail = ''
      this.#stderrSkipping = true
      this.#pushStderrText(RAW_LOG_STDERR_SKIPPED_TEXT)
      return
    }
    this.#stderrTail = joined.slice(newline + 1)
    this.#pushStderr(joined.slice(0, newline + 1))
  }

  /**
   * The stderr line in progress is cut (TurnRawOutput `stderrCut`): its held start is discarded —
   * flushing it would store half a line, maybe half a secret no mask matches — and a marker takes
   * its place. A runner's cut always dropped bytes; an ended output is marked only when a line was
   * held. The next stderr starts a new line: a runner resumes past the end of the cut line.
   */
  cutStderr(reason: 'batch_limit' | 'ended'): void {
    const held = this.#stderrTail.length > 0 || this.#stderrSkipping
    this.#stderrTail = ''
    this.#stderrSkipping = false
    if (this.#truncated) return
    if (reason === 'batch_limit') this.#pushStderrText(RAW_LOG_STDERR_BATCH_CUT_TEXT)
    else if (held) this.#pushStderrText(RAW_LOG_STDERR_ENDED_TEXT)
  }

  /** The segment so far, and an empty one in its place; `final` takes stderr's unfinished tail. */
  take(final = false): RawLogSegment | null {
    if (final && this.#stderrTail.length > 0) {
      const tail = this.#stderrTail
      this.#stderrTail = ''
      this.#pushStderr(tail)
    }
    if (this.#stdout.length === 0 && this.#stderr.length === 0) return null
    const segment = { stdout: this.#stdout, stderr: this.#stderr, bytes: this.#bytes }
    this.#stdout = []
    this.#stderr = ''
    this.#bytes = 0
    return segment
  }

  #pushStderr(text: string): void {
    this.#pushStderrText(maskEnvValues(text, this.values))
  }

  #pushStderrText(masked: string): void {
    if (!this.#admit(utf8(masked))) {
      this.#stderr += RAW_LOG_TRUNCATED_TEXT
      return
    }
    this.#stderr += masked
  }

  #admit(bytes: number): boolean {
    if (this.#total + bytes > RAW_LOG_ATTEMPT_BYTES) {
      this.#truncated = true
      return false
    }
    this.#total += bytes
    this.#bytes += bytes
    return true
  }
}
