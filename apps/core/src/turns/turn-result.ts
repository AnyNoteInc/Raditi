import {
  agentOutputLimits,
  turnOutputRejected,
  turnResultSchema,
  type AgentDriver,
  type AgentEvent,
  type TurnAction,
  type TurnResult,
} from '@repo/domain'

/** A fenced block: its body ends at the next fence, whatever the lines around it. */
const FENCED = /```(?:json)?[ \t]*\r?\n?([\s\S]*?)```/gi

/**
 * The one JSON candidate of a final message that wraps its result in prose or a code fence: the
 * body of its only fenced block, else everything from its first `{` to its last `}`. undefined
 * when the message has no candidate or more than one to choose from: several fenced blocks, or
 * a fenced block and braces outside it — what a message quotes in a block never outranks the
 * object next to it. One pass over a message the event schema already bounds; whether the
 * candidate is a result is not decided here.
 */
export function resultCandidate(message: string): string | undefined {
  const fenced = [...message.matchAll(FENCED)]
  if (fenced.length > 1) return undefined
  const [block] = fenced
  const outside = block
    ? message.slice(0, block.index) + message.slice(block.index + block[0].length)
    : message
  const start = outside.indexOf('{')
  const end = outside.lastIndexOf('}')
  const bare = start >= 0 && end > start ? outside.slice(start, end + 1) : undefined
  if (!block) return bare
  return bare === undefined ? block[1]!.trim() : undefined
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

/**
 * The result of a turn whose model answered the client in plain words and wrote no result object
 * (plan 111, БМ10): GLM-4.7-Flash often does. Taken only from a turn without a repository, as an
 * answer that changed nothing: the turn completed, reported no failure and no file change, and
 * its last message — after which the agent did nothing more — holds no brace (a broken object is
 * still a refusal) and fits a client message. undefined otherwise.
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
  if (text.includes('{') || text.includes('}')) return undefined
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
