import {
  agentOutputLimits,
  turnOutputRejected,
  turnResultSchema,
  type AgentDriver,
  type AgentEvent,
  type TurnAction,
  type TurnResult,
} from '@repo/domain'

/** A fenced code block of CommonMark, by its place in a text. */
export interface FencedBlock {
  /** The offset of its opening fence. */
  start: number
  /** The offset after its closing fence; the end of the text for a block never closed. */
  end: number
  /** The first word of its info string, in lower case: `json`, `mermaid`; empty — none. */
  language: string
  /** The lines between its fences. */
  body: string
  closed: boolean
}

/** A line that opens a block: up to three spaces, then three backticks or tildes or more. */
const OPENING_FENCE = /^ {0,3}(`{3,}|~{3,})([\s\S]*)$/
/** A line that may close one: the same kind of fence and nothing after it but white space. */
const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/

/**
 * The fenced code blocks of a text, as CommonMark — and so the chat — reads them (plan 113, СД14):
 * a fence starts a line, after up to three spaces; the info string of a backtick fence holds no
 * backtick; a block is closed by a line of the same character at least as long and nothing else,
 * or runs to the end of the text. A fence inside a line is no fence — nor one inside a string of
 * JSON, where a line break is the two characters `\n`. One pass, line by line.
 */
export function fencedBlocks(text: string): FencedBlock[] {
  const blocks: FencedBlock[] = []
  let open: { start: number; fence: string; language: string; from: number } | null = null
  for (let offset = 0; offset <= text.length;) {
    const newline = text.indexOf('\n', offset)
    const lineEnd = newline < 0 ? text.length : newline
    const next = lineEnd + 1
    const line = text.slice(offset, lineEnd).replace(/\r$/, '')
    if (open) {
      const fence = CLOSING_FENCE.exec(line)?.[1]
      if (fence && fence[0] === open.fence[0] && fence.length >= open.fence.length) {
        const { start, language, from } = open
        blocks.push({ start, end: lineEnd, language, body: text.slice(from, offset), closed: true })
        open = null
      }
    } else {
      const [, fence, info] = OPENING_FENCE.exec(line) ?? []
      if (fence && info !== undefined && !(fence[0] === '`' && info.includes('`'))) {
        const language = (info.trim().split(/\s/, 1)[0] ?? '').toLowerCase()
        open = { start: offset, fence, language, from: next }
      }
    }
    offset = next
  }
  if (open) {
    const { start, language, from } = open
    blocks.push({ start, end: text.length, language, body: text.slice(from), closed: false })
  }
  return blocks
}

/** The text without its fenced code blocks: what of it is prose (plan 113, СД14). */
export function withoutFencedBlocks(text: string): string {
  let prose = ''
  let from = 0
  for (const block of fencedBlocks(text)) {
    prose += text.slice(from, block.start)
    from = block.end
  }
  return prose + text.slice(from)
}

/** A block a model puts its result object in: no language, or `json`. */
const resultBlock = (block: FencedBlock) => block.language === '' || block.language === 'json'

/**
 * The one JSON candidate of a final message that wraps its result in prose or a code fence: the
 * body of its only closed block without a language or of `json`, else everything from its first
 * `{` to its last `}`. undefined when the message has no candidate or more than one to choose
 * from: several such blocks, or one and braces outside it — what a message quotes in a block
 * never outranks the object next to it. Only a fence that starts a line is a block (plan 113,
 * СД14): an object whose `client_message` holds a diagram carries its fences inside a string,
 * on one line, and is the bare candidate. One pass over a message the event schema already
 * bounds; whether the candidate is a result is not decided here.
 */
export function resultCandidate(message: string): string | undefined {
  const fenced = fencedBlocks(message).filter((block) => block.closed && resultBlock(block))
  if (fenced.length > 1) return undefined
  const [block] = fenced
  const outside = block ? message.slice(0, block.start) + message.slice(block.end) : message
  const start = outside.indexOf('{')
  const end = outside.lastIndexOf('}')
  const bare = start >= 0 && end > start ? outside.slice(start, end + 1) : undefined
  if (!block) return bare
  return bare === undefined ? block.body.trim() : undefined
}

/**
 * What a compaction ends with: the model wrote a summary for the next turn, not an answer to the
 * client, so the platform says what happened. Nothing changed, and no file is named.
 */
const COMPACTED: TurnResult = {
  summary: 'The session was compacted',
  change_type: 'none',
  client_message: 'Готово: переписка сжата. Агент продолжит с её кратким пересказом.',
  files_changed: [],
  questions: [],
  needs_approval: false,
  risk: 'low',
}

/**
 * The validated result of a turn whose agent finished — spec §8 «Итог хода». The driver reads its
 * final message first. A model whose CLI does not enforce the output schema tends to wrap the
 * object in a sentence or a code fence: that message is read once more through the driver, from
 * its one JSON candidate. Only the last message counts, and nothing is accepted that the driver
 * and the schema do not accept as a whole — but a prose answer (`proseAnswer`, below), which the
 * schema still accepts as a whole. A message of the largest size an event holds gets no
 * second reading: a driver cuts a longer one to that size and marks the cut so that it never
 * parses, and the candidate would leave the mark out — with whatever the cut removed, a second
 * object or a brace of the prose that would have refused the message.
 *
 * Not done here: spec §8 gives the agent one attempt to fix an invalid result. That is a second
 * exec in the same container — new driver files, argv and secrets after the first exec, a second
 * exec in the journal that recovery tells from the first — and neither TurnExecution.launch nor
 * the runner's `launch` command carries any of it yet. Until they do (P12), an invalid result
 * ends the turn as TURN_OUTPUT_REJECTED and the client may run it again — unless `prose` is set
 * (a turn without a repository) and the model answered in plain words (`proseAnswer`, БМ10).
 */
/** Control characters inside JSON string literals, escaped as JSON.parse expects. */
const CONTROL_ESCAPES: Readonly<Record<string, string>> = { '\n': '\\n', '\r': '\\r', '\t': '\\t' }

function escapeControlsInStrings(text: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (const char of text) {
    if (!inString) {
      if (char === '"') inString = true
      out += char
      continue
    }
    if (escaped) {
      escaped = false
      out += char
      continue
    }
    if (char === '\\') escaped = true
    else if (char === '"') inString = false
    else if (char < ' ') {
      out += CONTROL_ESCAPES[char] ?? `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
      continue
    }
    out += char
  }
  return out
}

function parseRawObject(text: string): Record<string, unknown> | null {
  for (const source of [text, escapeControlsInStrings(text)]) {
    try {
      const value: unknown = JSON.parse(source)
      if (value !== null && typeof value === 'object' && !Array.isArray(value))
        return value as Record<string, unknown>
    } catch {
      // Try the escaped pass, else reject.
    }
  }
  return null
}

/** Cuts `text` to at most `max` UTF-16 code units without splitting a surrogate pair. */
function cutUtf16(text: string, max: number): string {
  if (text.length <= max) return text
  if (max <= 0) return ''
  let end = max
  const last = text.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return text.slice(0, end)
}

/** Cuts a plain prose field (`summary`, `chat_title`, a question) at a word boundary with `…`. */
function clipPlainField(text: string, max: number): string {
  if (text.length <= max) return text
  const room = max - 1
  const head = cutUtf16(text, room)
  const space = Math.max(head.lastIndexOf(' '), head.lastIndexOf('\n'))
  const kept = (space > room * 0.6 ? head.slice(0, space) : head).trimEnd()
  return kept.length > 0 ? `${kept}…` : `${head}…`
}

const DIAGRAM_BLOCK_LANGUAGES = new Set(['mermaid', 'plantuml'])

/**
 * Cuts an over-long `client_message` to `max` UTF-16 code units without losing the turn: drops an
 * unclosed diagram block (or a late unclosed code block) that the cut split in half, closes an
 * early unclosed code block cleanly, and trims plain prose to a paragraph, line or word boundary
 * with `…`.
 */
function clipClientMessage(text: string, max: number): string {
  if (text.length <= max) return text
  const marker = '…'
  const room = max - marker.length
  let head = cutUtf16(text, room)
  const blocks = fencedBlocks(head)
  const lastBlock = blocks.at(-1)
  if (lastBlock && !lastBlock.closed) {
    const before = head.slice(0, lastBlock.start).trimEnd()
    const dropBlock =
      before.length > 0 &&
      (DIAGRAM_BLOCK_LANGUAGES.has(lastBlock.language) || before.length >= room * 0.5)
    if (dropBlock) {
      head = before
    } else {
      const lineEnd = head.indexOf('\n', lastBlock.start)
      const fenceLine =
        lineEnd < 0 ? head.slice(lastBlock.start) : head.slice(lastBlock.start, lineEnd)
      const opening = OPENING_FENCE.exec(fenceLine)?.[1] ?? '```'
      const closing = `\n${opening}\n${marker}`
      if (max > closing.length) {
        const body = cutUtf16(text, max - closing.length).trimEnd()
        if (body.length > lastBlock.start) return `${body}${closing}`
      }
      head = before
    }
  } else {
    const para = head.lastIndexOf('\n\n')
    const line = head.lastIndexOf('\n')
    const space = head.lastIndexOf(' ')
    if (para > room * 0.65) head = head.slice(0, para).trimEnd()
    else if (line > room * 0.7) head = head.slice(0, line).trimEnd()
    else if (space > room * 0.7) head = head.slice(0, space).trimEnd()
    else head = head.trimEnd()
  }
  const suffix = head.includes('\n') && head.length + 3 <= max ? `\n\n${marker}` : marker
  return head.length > 0 ? `${head}${suffix}` : `${cutUtf16(text, room)}${marker}`
}

const KNOWN_RESULT_KEYS = new Set<string>(Object.keys(turnResultSchema.shape))

/**
 * If a complete result candidate only exceeds the string limits of its prose fields (`summary`,
 * `client_message`, `chat_title` or an item of `questions`), clips those fields so a finished turn
 * is not lost to an imprecise character count. Structural, enum and path checks remain strict.
 */
function clipOverlongResult(candidate: string): string | undefined {
  const raw = parseRawObject(candidate)
  if (!raw) return undefined
  for (const key of Object.keys(raw)) if (!KNOWN_RESULT_KEYS.has(key)) return undefined
  let changed = false
  const next: Record<string, unknown> = { ...raw }
  if (typeof next.summary === 'string' && next.summary.length > agentOutputLimits.summary) {
    next.summary = clipPlainField(next.summary, agentOutputLimits.summary)
    changed = true
  }
  if (
    typeof next.client_message === 'string' &&
    next.client_message.length > agentOutputLimits.clientMessage
  ) {
    next.client_message = clipClientMessage(next.client_message, agentOutputLimits.clientMessage)
    changed = true
  }
  if (typeof next.chat_title === 'string' && next.chat_title.length > agentOutputLimits.chatTitle) {
    next.chat_title = clipPlainField(next.chat_title, agentOutputLimits.chatTitle)
    changed = true
  }
  if (
    Array.isArray(next.questions) &&
    next.questions.some(
      (item): item is string =>
        typeof item === 'string' && item.length > agentOutputLimits.question,
    )
  ) {
    next.questions = next.questions.map((item) =>
      typeof item === 'string' && item.length > agentOutputLimits.question
        ? clipPlainField(item, agentOutputLimits.question)
        : item,
    )
    changed = true
  }
  return changed ? JSON.stringify(next) : undefined
}

/**
 * Closed-set diagnostic reason for `TURN_OUTPUT_REJECTED` logs: names only platform categories or
 * known schema keys, never any key or text written by the agent.
 */
function rejectionReason(
  events: readonly AgentEvent[],
  last: Extract<AgentEvent, { type: 'message' }> | undefined,
  whole: boolean,
  candidate: string | undefined,
): string {
  if (!last) return 'no_message'
  if (!whole) return 'truncated_message'
  if (events.some((event) => event.type === 'failed')) return 'agent_failed'
  if (events.at(-1)?.type !== 'completed') return 'not_completed'
  if (candidate === undefined) return 'no_candidate'
  const raw = parseRawObject(candidate)
  if (!raw) return 'invalid_json'
  const checked = turnResultSchema.safeParse(raw)
  if (checked.success) return 'driver_rejected'
  const issues = checked.error.issues
  const issue =
    issues.find((item) => item.code === 'unrecognized_keys') ??
    issues.find((item) => item.code !== 'too_big') ??
    issues[0]
  if (!issue) return 'schema_invalid'
  if (issue.code === 'unrecognized_keys') return 'schema_extra_key'
  const key = issue.path[0]
  if (typeof key === 'string' && KNOWN_RESULT_KEYS.has(key))
    return issue.code === 'too_big' ? `schema_${key}_too_big` : `schema_${key}`
  return 'schema_invalid'
}

export function readTurnResult(
  driver: Pick<AgentDriver, 'extractResult'>,
  events: readonly AgentEvent[],
  action?: TurnAction,
  options: { prose?: boolean } = {},
): TurnResult {
  if (action === 'compact') {
    if (events.at(-1)?.type !== 'completed')
      throw turnOutputRejected('The compaction did not end', { reason: 'compaction_incomplete' })
    return { ...COMPACTED }
  }
  let parsed = turnResultSchema.safeParse(driver.extractResult(events, null))
  let last: Extract<AgentEvent, { type: 'message' }> | undefined
  let whole = false
  let candidate: string | undefined
  if (!parsed.success) {
    last = events.findLast((event) => event.type === 'message')
    whole = last !== undefined && last.text.length < agentOutputLimits.messageText
    candidate = whole ? resultCandidate(last!.text) : undefined
    if (candidate !== undefined && candidate !== last!.text.trim())
      parsed = turnResultSchema.safeParse(driver.extractResult(events, candidate))
    if (!parsed.success && candidate !== undefined) {
      const clipped = clipOverlongResult(candidate)
      if (clipped !== undefined)
        parsed = turnResultSchema.safeParse(driver.extractResult(events, clipped))
    }
  }
  if (!parsed.success && options.prose) {
    const answer = proseAnswer(events)
    if (answer !== undefined) return answer
  }
  // Only a fixed text and a closed-set reason: never quote keys or values the agent chose.
  if (!parsed.success)
    throw turnOutputRejected('Agent result failed its schema', {
      reason: rejectionReason(events, last, whole, candidate),
    })
  return parsed.data
}

/** What may follow the final message of a turn that ended cleanly. */
const AFTER_ANSWER = new Set<AgentEvent['type']>(['draft', 'usage', 'completed'])

/** A brace: what a result object, whole or broken, is made of. */
const hasBrace = (text: string) => text.includes('{') || text.includes('}')

/**
 * The result of a turn whose model answered the client in plain words and wrote no result object
 * (plan 111, БМ10): GLM-4.7-Flash often does. Taken only from a turn without a repository, as an
 * answer that changed nothing: the turn completed, reported no failure and no file change, and
 * its last message — after which the agent did nothing more — fits a client message and holds no
 * brace outside its fenced code blocks (a broken object is still a refusal). The braces of a
 * diagram or of code in a fenced block are not prose: a decision `B{…}` of Mermaid or a class of
 * PlantUML no longer costs the client the answer (plan 113, СД14). A block without a language or
 * of `json` is where a model puts its result object, so a brace there still refuses the answer.
 * undefined otherwise.
 */
function proseAnswer(events: readonly AgentEvent[]): TurnResult | undefined {
  const index = events.findLastIndex((event) => event.type === 'message')
  if (index < 0) return undefined
  const after = events.slice(index + 1)
  if (!after.some((event) => event.type === 'completed')) return undefined
  if (after.some((event) => !AFTER_ANSWER.has(event.type))) return undefined
  if (events.some((event) => event.type === 'failed' || event.type === 'file_change'))
    return undefined
  const text = (events[index] as Extract<AgentEvent, { type: 'message' }>).text.trim()
  if (hasBrace(withoutFencedBlocks(text))) return undefined
  if (fencedBlocks(text).some((block) => resultBlock(block) && hasBrace(block.body)))
    return undefined
  const parsed = turnResultSchema.safeParse({
    summary: 'The agent answered in words without a result object',
    change_type: 'none',
    client_message: text,
    files_changed: [],
    questions: [],
    needs_approval: false,
    risk: 'low',
  })
  return parsed.success ? parsed.data : undefined
}
