import {
  agentEventSchema,
  agentTodoLimits,
  clipCommandOutput,
  maskEnvValuesDeep,
  toolCallCodeSchema,
  toolCallHostSchema,
  turnOutputRejected,
  type AgentEvent,
} from '@repo/domain'

/**
 * An item of the agent's plan cut back to its limit the way the driver cuts it
 * (docs/plan/89-agent-todos.md, §5.2): whole characters and «…» — an astral one takes two units
 * of `length`, and the schema counts those.
 */
function clipTodoText(text: string): string {
  if (text.length <= agentTodoLimits.text) return text
  const room = agentTodoLimits.text - 1
  let kept = ''
  for (const char of text) {
    if (kept.length + char.length > room) break
    kept += char
  }
  return `${kept}…`
}

type ToolCallEvent = Extract<AgentEvent, { type: 'tool_call' }>

/** A call without a code or a host that no longer passes its schema; a new object. */
function withCheckedDetails(event: ToolCallEvent): ToolCallEvent {
  const { code, host, ...rest } = event
  return {
    ...rest,
    ...(code !== undefined && toolCallCodeSchema.safeParse(code).success ? { code } : {}),
    ...(host !== undefined && toolCallHostSchema.safeParse(host).success ? { host } : {}),
  }
}

/**
 * The agent's events with every value of the client's variables of the turn replaced by
 * ENV_VALUE_MASK (docs/plan/53-chat-preview-release.md, Р13). The agent's commands may print a
 * value; the journal, the feed and the logs never hold one. The executor masks each line before
 * it is parsed (readTurnOutput of @repo/local-turns), so here nothing is left to mask; core still
 * checks every batch before it is journaled, whichever executor read it, and checks each event
 * it changes against its schema again.
 */
export function maskTurnEvents(
  events: readonly AgentEvent[],
  values: readonly string[],
): AgentEvent[] {
  if (values.length === 0) return [...events]
  return events.map((event) => {
    let masked = maskEnvValuesDeep(event, values)
    // A mask may be longer than the value it hides: what a command printed is clipped again,
    // rather than a turn failing on the output the chat only shows.
    if (masked.type === 'command' && masked.output !== undefined) {
      const clipped = clipCommandOutput(masked.output)
      masked.output = clipped.output
      if (clipped.outputCut) masked.outputCut = true
    }
    // The same for the items of the agent's plan (ТД14): the client sees them beside the chat.
    // A new object: with nothing to mask, maskEnvValuesDeep hands back the event it was given.
    if (masked.type === 'todo_list')
      masked = {
        ...masked,
        items: masked.items.map((item) => ({ ...item, text: clipTodoText(item.text) })),
      }
    // The operator-only details of a call (docs/plan/101-harness-reliability.md, С1): a mask in
    // a code or a host leaves no code or host, rather than a turn failing on what only the
    // operator reads.
    if (masked.type === 'tool_call') masked = withCheckedDetails(masked)
    const checked = agentEventSchema.safeParse(masked)
    if (!checked.success) throw turnOutputRejected('Agent event failed its schema')
    return checked.data
  })
}
