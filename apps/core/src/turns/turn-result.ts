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
export function readTurnResult(
  driver: Pick<AgentDriver, 'extractResult'>,
  events: readonly AgentEvent[],
  action?: TurnAction,
  options: { prose?: boolean } = {},
): TurnResult {
  if (action === 'compact') {
    if (events.at(-1)?.type !== 'completed') throw turnOutputRejected('The compaction did not end')
    return { ...COMPACTED }
  }
  let parsed = turnResultSchema.safeParse(driver.extractResult(events, null))
  if (!parsed.success) {
    const last = events.findLast((event) => event.type === 'message')
    const whole = last !== undefined && last.text.length < agentOutputLimits.messageText
    const candidate = whole ? resultCandidate(last.text) : undefined
    if (candidate !== undefined && candidate !== last!.text.trim())
      parsed = turnResultSchema.safeParse(driver.extractResult(events, candidate))
  }
  if (!parsed.success && options.prose) {
    const answer = proseAnswer(events)
    if (answer !== undefined) return answer
  }
  // Only a fixed text: the issues of a schema error name keys and values the agent chose.
  if (!parsed.success) throw turnOutputRejected('Agent result failed its schema')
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
