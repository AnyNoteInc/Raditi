import { Buffer } from 'node:buffer'

import {
  agentEventSchema,
  agentOutputLimits,
  containsEnvValue,
  maskEnvValues,
  maskEnvValuesDeep,
  turnOutputRejected,
  turnOutputTooLarge,
  type AgentDriver,
  type AgentEvent,
  type ExecCursor,
  type ExecHandle,
  type TurnRawOutput,
} from '@repo/domain'

const MAX_BYTES = 32 * 1024 * 1024
/** What the drivers' parsers read of one line: a longer one yields no events there either. */
const MAX_LINE_BYTES = 256 * 1024
const MAX_CHUNKS = 100_000
/** Left in the raw log in place of a stdout line longer than MAX_LINE_BYTES (plan 101, К2). */
export const RAW_SKIPPED_LINE = JSON.stringify({ type: 'raditi_raw_log', skipped: true })
/**
 * Left in place of a stdout line longer than MAX_LINE_BYTES, as the agent's message: a result is
 * read only from the last message, so a skipped final line never revives an older one. Not JSON.
 */
export const SKIPPED_LINE_MESSAGE = '[Часть вывода агента пропущена: слишком длинная строка]'

/** Where reading starts: a re-attached exec continues from the journal's cursor and count. */
export interface TurnOutputStart {
  cursor: ExecCursor
  /** Events journaled before: the per-turn limits span the reconnect. */
  eventCount: number
}

/** The finished event of a draft's kind: a draft is never superseded across it. */
const FINISHED_KIND = { text: 'message', reasoning: 'reasoning' } as const

/**
 * A batch without the drafts the next draft of the same part has superseded (plan 101, Б8): a
 * whole draft (no `from`) carries the text of its part from the start, so the last one of a part in a batch
 * stands for those before it. A draft is superseded only by the next draft of its kind, before
 * that kind's finished event, and only when that draft continues its text — the next part may
 * begin another text. The last draft of each part stays: a viewer of a running turn sees it, and
 * a failed turn keeps it as its only trace. Drafts in different batches are not compared: each
 * batch is journaled before the next chunk is read.
 */
export function withLatestDrafts(batch: readonly AgentEvent[]): AgentEvent[] {
  return batch.filter((event, index) => {
    // A piece with `from` holds only the text added since the previous draft: it is never
    // superseded, and a whole draft is not superseded by a piece either.
    if (event.type !== 'draft' || event.from !== undefined) return true
    for (let at = index + 1; at < batch.length; at++) {
      const next = batch[at]!
      if (next.type === FINISHED_KIND[event.kind]) return true
      if (next.type === 'draft' && next.kind === event.kind) {
        return next.from !== undefined || !next.text.startsWith(event.text)
      }
    }
    return true
  })
}

/**
 * A line of the agent's output with every value of the client's variables masked before the
 * driver parses it (docs/plan/53-chat-preview-release.md, Р13): the parser clips long text,
 * and a value cut there could no longer be found. A JSON line is masked string by string — a
 * value with a quote in it may spell a piece of the line's own syntax — any other line as text.
 */
export function maskOutputLine(text: string, values: readonly string[]): string {
  if (values.length === 0 || !containsEnvValue(text, values)) return text
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return maskEnvValues(text, values)
  }
  return JSON.stringify(maskEnvValuesDeep(parsed, values))
}

/**
 * Strict byte accounting precedes decoding. A line longer than the parsers read — the whole
 * output of a tool in one row of the CLI, say — does not end the turn: it is skipped whole,
 * neither kept nor decoded, and leaves SKIPPED_LINE_MESSAGE in its place, so an over-long final
 * line cannot revive an older result. Everything a turn prints stays bounded by MAX_BYTES.
 * The values of the client's variables of the turn (`envValues`) are masked in each line before
 * it is parsed (maskOutputLine). Returns only the events read here.
 *
 * `raw`, when given, receives the complete stdout lines as they were decoded (before masking) and
 * the stderr text, for the operator's sealed log (docs/plan/101-harness-reliability.md, К2): core
 * masks them before it stores them. An over-long line goes as a marker; `raw` never stops reading.
 */
export async function readTurnOutput(
  handle: Pick<ExecHandle, 'output'>,
  driver: Pick<AgentDriver, 'parseEvent'>,
  record: (cursor: ExecCursor, events: AgentEvent[]) => Promise<void>,
  assertActive: () => void,
  knownSecrets: readonly string[] = [],
  start: TurnOutputStart = { cursor: { stdout: 0, stderr: 0 }, eventCount: 0 },
  envValues: readonly string[] = [],
  raw?: (output: TurnRawOutput) => void,
): Promise<{ events: AgentEvent[]; cursor: ExecCursor }> {
  const tell = (output: TurnRawOutput) => {
    if (!raw) return
    try {
      raw(output)
    } catch {
      // The sealed log is evidence for the operator, never a reason to stop the turn.
    }
  }
  const stderrText = new TextDecoder('utf-8')
  let rawLines: string[] = []
  const cursor = { stdout: start.cursor.stdout, stderr: start.cursor.stderr }
  const events: AgentEvent[] = []
  let pending = Buffer.alloc(0)
  /** Bytes of the unfinished stdout line: kept in `pending`, or skipped once it is over-long. */
  let lineBytes = 0
  let skipping = false
  let chunks = 0
  /** Counted as journaled: superseded drafts are gone before the per-turn limit is checked. */
  const accept = (parsed: AgentEvent[]): AgentEvent[] => {
    const kept = withLatestDrafts(parsed)
    if (start.eventCount + events.length + kept.length > agentOutputLimits.turnEvents)
      throw turnOutputTooLarge('Agent event limit exceeded')
    events.push(...kept)
    return kept
  }
  const decode = (line: Uint8Array): AgentEvent[] => {
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(line)
    } catch {
      throw turnOutputRejected('Agent output is not valid UTF-8')
    }
    if (raw) rawLines.push(text)
    const containsSecret = (value: unknown): boolean => {
      if (typeof value === 'string')
        return knownSecrets.some((secret) => secret.length > 0 && value.includes(secret))
      if (Array.isArray(value)) return value.some(containsSecret)
      if (value !== null && typeof value === 'object')
        return Object.values(value).some(containsSecret)
      return false
    }
    if (containsSecret(text)) throw turnOutputRejected('Agent output contains a turn credential')
    const parsed = driver.parseEvent(maskOutputLine(text, envValues)).map((event) => {
      const checked = agentEventSchema.safeParse(event)
      if (!checked.success) throw turnOutputRejected('Agent event failed its schema')
      return checked.data
    })
    if (containsSecret(parsed)) throw turnOutputRejected('Agent output contains a turn credential')
    return parsed
  }
  const skipped = (): AgentEvent[] => {
    if (raw) rawLines.push(RAW_SKIPPED_LINE)
    return [{ type: 'message', text: SKIPPED_LINE_MESSAGE }]
  }
  for await (const chunk of handle.output()) {
    assertActive()
    if (++chunks > MAX_CHUNKS) throw turnOutputTooLarge('Agent output chunk limit exceeded')
    if (
      !['stdout', 'stderr'].includes(chunk.stream) ||
      !(chunk.data instanceof Uint8Array) ||
      chunk.data.byteLength === 0 ||
      chunk.offset !== cursor[chunk.stream]
    )
      throw turnOutputRejected('Invalid agent output stream')
    cursor[chunk.stream] += chunk.data.byteLength
    if (cursor.stdout + cursor.stderr > MAX_BYTES)
      throw turnOutputTooLarge('Agent output limit exceeded')
    const batch: AgentEvent[] = []
    if (chunk.stream === 'stderr' && raw) {
      const text = stderrText.decode(chunk.data, { stream: true })
      if (text) tell({ stderr: text })
    }
    if (chunk.stream === 'stdout') {
      let offset = 0
      const bytes = Buffer.from(chunk.data)
      while (offset < bytes.length) {
        const newline = bytes.indexOf(10, offset)
        const end = newline < 0 ? bytes.length : newline
        lineBytes += end - offset
        if (lineBytes > MAX_LINE_BYTES) {
          skipping = true
          pending = Buffer.alloc(0)
        } else pending = Buffer.concat([pending, bytes.subarray(offset, end)])
        if (newline < 0) break
        batch.push(...(skipping ? skipped() : decode(pending)))
        pending = Buffer.alloc(0)
        lineBytes = 0
        skipping = false
        offset = newline + 1
      }
    }
    // The caller persists the cursor together with the events before consuming another chunk.
    // A durable stdout cursor only acknowledges complete lines. On reconnect the
    // trailing partial line is replayed in full instead of losing its prefix; replaying stderr
    // and lines without events is idempotent, so only chunks that yield events are journaled.
    if (rawLines.length > 0) {
      tell({ stdout: rawLines })
      rawLines = []
    }
    const kept = accept(batch)
    if (kept.length > 0) await record({ ...cursor, stdout: cursor.stdout - lineBytes }, kept)
  }
  if (skipping) await record({ ...cursor }, accept(skipped()))
  else if (pending.length > 0) await record({ ...cursor }, accept(decode(pending)))
  if (rawLines.length > 0) tell({ stdout: rawLines })
  return { events, cursor }
}
