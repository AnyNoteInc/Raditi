import { Buffer } from 'node:buffer'

import { maskEnvValues, maskEnvValuesDeep } from '@repo/domain'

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
/** The last line of a part whose attempt reached RAW_LOG_ATTEMPT_BYTES. */
export const RAW_LOG_TRUNCATED_LINE = JSON.stringify({ type: 'raditi_raw_log', truncated: true })
export const RAW_LOG_TRUNCATED_TEXT = '\n[raditi: raw log truncated]\n'

const utf8 = (text: string) => Buffer.byteLength(text, 'utf8')

/** A wrapper's draft row: `{"type":"raditi_draft", …}` and nothing else. */
export function isDraftLine(line: string): boolean {
  if (!line.includes('raditi_draft')) return false
  try {
    const row: unknown = JSON.parse(line)
    return (
      row !== null &&
      typeof row === 'object' &&
      !Array.isArray(row) &&
      (row as { type?: unknown }).type === 'raditi_draft'
    )
  } catch {
    return false
  }
}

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
    const joined = this.#stderrTail + text
    const newline = joined.lastIndexOf('\n')
    if (newline < 0) {
      // A line without an end is kept whole up to the limit of a line, then taken as it is.
      if (utf8(joined) <= RAW_LOG_LINE_BYTES) {
        this.#stderrTail = joined
        return
      }
      this.#stderrTail = ''
      this.#pushStderr(joined)
      return
    }
    this.#stderrTail = joined.slice(newline + 1)
    this.#pushStderr(joined.slice(0, newline + 1))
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
    const masked = maskEnvValues(text, this.values)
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
