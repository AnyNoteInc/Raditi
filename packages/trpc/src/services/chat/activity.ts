import type { Prisma, PrismaClient } from '@repo/db'
import {
  agentEventSchema,
  agentOutputLimits,
  agentTodoLimits,
  agentTodoStatuses,
  joinDraft,
  type AgentEvent,
  type JoinedDraft,
} from '@repo/domain'
import { z } from 'zod'

import { accessibleTask, taskNotFound } from './access.ts'

// The work of the agent as it goes (owner's decision of 26.10.2026: «при работе агента выводи
// всю информацию, все что он выводит»): what the agent wrote, ran and changed in one turn of a
// dialog, from the journal rows `turn.output` core wrote — after `maskTurnEvents`, so a value of
// the client's variables never is in them. The rows stay out of the feed (`client_visible` is
// false). They have two readers for the page: this one, and `task.todo` (services/chat/todo.ts),
// which takes of them only the last `todo_list` of a turn — the plan of the agent beside the chat
// (docs/plan/89-agent-todos.md). A `failed` event's reason is raw CLI or provider text and never
// shown (spec §8), and `started`, `usage` and `completed` say nothing to the client. The turn's
// final message is its result object: the dialog shows it as its answer. A `reasoning` event is
// the model's raw thought: it is given like the rest, and the page draws it only for a viewer who
// asked (docs/plan/61-chats-first.md, К32). A `todo_list` is given whole, each one: «Ход работы»
// keeps a line of it when the count or the item at work changes (ТД8).

/**
 * An answer ends after the row that reaches one of these: rows, events, or UTF-16 units of the
 * events' text. A row is given whole, and a journal row is at most 1 MiB (TaskEventTurnJournal).
 */
export const activityLimits = Object.freeze({ rows: 40, events: 400, text: 256 * 1024 })

/**
 * How far back a draft a page ends on is looked for its start (plan 101, Б8): rows of one read,
 * and of all reads. A part of at most a message's length takes a few hundred pieces, one a row.
 */
export const draftLookBack = Object.freeze({ rows: 100, total: 400 })

const shownEvent = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('message'),
    text: z.string().max(agentOutputLimits.messageText),
  }),
  z.strictObject({
    type: z.literal('reasoning'),
    text: z.string().max(agentOutputLimits.messageText),
  }),
  /**
   * What the agent is writing now: a thought, words, or the answer of the turn — the text of
   * `client_message` of the result it is writing, as far as it goes. Stands only until the next
   * event of the turn.
   */
  z.strictObject({
    type: z.literal('draft'),
    kind: z.enum(['text', 'reasoning', 'answer']),
    text: z.string().max(agentOutputLimits.messageText),
  }),
  z.strictObject({
    type: z.literal('command'),
    command: z.string().max(agentOutputLimits.command),
    exitCode: z.number().int().nullable(),
    output: z.string().max(agentOutputLimits.commandOutput).optional(),
    outputCut: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal('file_change'),
    path: z.string().max(agentOutputLimits.path),
    change: z.enum(['add', 'update', 'delete']),
  }),
  z.strictObject({
    type: z.literal('tool_call'),
    tool: z.string().max(agentOutputLimits.tool),
    ok: z.boolean(),
  }),
  z.strictObject({
    type: z.literal('question'),
    text: z.string().max(agentOutputLimits.questionText),
    options: z.array(z.string().max(agentOutputLimits.questionOption)),
  }),
  /**
   * The agent's whole to-do list at that moment (docs/plan/89-agent-todos.md, ТД8): the line
   * «План работы» of «Ход работы» opens on it.
   */
  z.strictObject({
    type: z.literal('todo_list'),
    items: z
      .array(
        z.strictObject({
          text: z.string().min(1).max(agentTodoLimits.text),
          status: z.enum(agentTodoStatuses),
        }),
      )
      .max(agentTodoLimits.items),
    omitted: z
      .strictObject({
        completed: z.number().int().min(0).max(agentTodoLimits.omitted),
        other: z.number().int().min(0).max(agentTodoLimits.omitted),
      })
      .optional(),
  }),
])

/** One event of the agent's work as the page shows it; `id` — `<row id>:<index in the row>`. */
export const activityEventSchema = z.intersection(
  z.strictObject({ id: z.string().regex(/^[1-9]\d{0,18}:\d{1,5}$/) }),
  shownEvent,
)
export type ActivityEvent = z.output<typeof activityEventSchema>

export interface TurnActivity {
  events: ActivityEvent[]
  /** The id of the last journal row read, or the `after` of the request. */
  cursor: string
  more: boolean
}

/** The turn's answer: the object the platform reads as its result, not words to show again. */
const RESULT_KEY = '"client_message"'

const ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  '\\': '\\',
  '/': '/',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
}

/**
 * The words of `client_message` in a result the agent has not finished writing: the JSON string
 * from its opening quote up to its closing one or to where the text ends so far, unescaped; a
 * cut escape at the end is left out. null — the text names no answer yet.
 */
export function draftAnswer(text: string): string | null {
  const key = text.indexOf(RESULT_KEY)
  if (key < 0) return null
  const open = /^\s*:\s*"/.exec(text.slice(key + RESULT_KEY.length))
  if (open === null) return null
  let answer = ''
  for (let at = key + RESULT_KEY.length + open[0].length; at < text.length; at += 1) {
    const char = text[at]!
    if (char === '"') break
    if (char !== '\\') {
      answer += char
      continue
    }
    const next = text[at + 1]
    if (next === undefined) break
    if (next === 'u') {
      const hex = text.slice(at + 2, at + 6)
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) break
      answer += String.fromCharCode(Number.parseInt(hex, 16))
      at += 5
      continue
    }
    answer += ESCAPES[next] ?? next
    at += 1
  }
  return answer
}

/** What of one event the page shows; null — nothing. */
export function shownActivity(event: AgentEvent): z.output<typeof shownEvent> | null {
  switch (event.type) {
    case 'message':
      return event.text.trim() === '' || event.text.includes(RESULT_KEY)
        ? null
        : { type: 'message', text: event.text }
    case 'reasoning':
      return { type: 'reasoning', text: event.text }
    case 'draft': {
      if (event.kind === 'reasoning') return { type: 'draft', kind: 'reasoning', text: event.text }
      // The result being written: its words for the client, never the object itself.
      const head = event.text.trimStart()
      if (head.startsWith('{') || head.startsWith('```') || event.text.includes(RESULT_KEY)) {
        const answer = draftAnswer(event.text)
        return answer === null || answer.trim() === ''
          ? null
          : { type: 'draft', kind: 'answer', text: answer }
      }
      return { type: 'draft', kind: 'text', text: event.text }
    }
    case 'command':
      return {
        type: 'command',
        command: event.command,
        exitCode: event.exitCode,
        ...(event.output === undefined ? {} : { output: event.output }),
        ...(event.outputCut === true ? { outputCut: true } : {}),
      }
    case 'file_change':
      return { type: 'file_change', path: event.path, change: event.change }
    case 'tool_call':
      return { type: 'tool_call', tool: event.tool, ok: event.ok }
    case 'question':
      return { type: 'question', text: event.text, options: [...event.options] }
    case 'todo_list':
      return {
        type: 'todo_list',
        items: event.items.map((item) => ({ text: item.text, status: item.status })),
        ...(event.omitted === undefined
          ? {}
          : { omitted: { completed: event.omitted.completed, other: event.omitted.other } }),
      }
    case 'started':
    case 'usage':
    case 'completed':
    case 'failed':
      return null
  }
}

const textOf = (event: z.output<typeof shownEvent>): number => {
  switch (event.type) {
    case 'message':
    case 'reasoning':
    case 'draft':
      return event.text.length
    case 'command':
      return event.command.length
    case 'file_change':
      return event.path.length
    case 'tool_call':
      return event.tool.length
    case 'question':
      return event.text.length + event.options.reduce((sum, option) => sum + option.length, 0)
    case 'todo_list':
      return event.items.reduce((sum, item) => sum + item.text.length, 0)
  }
}

type DraftKind = JoinedDraft['kind']

/** The finished event of a draft's kind: a piece of an earlier part is never joined across it. */
const FINISHED: Readonly<Record<DraftKind, AgentEvent['type']>> = {
  text: 'message',
  reasoning: 'reasoning',
}

/** The draft a page shows of what is joined: the answer of a result, never the object itself. */
const shownDraft = (draft: JoinedDraft) =>
  shownActivity({ type: 'draft', kind: draft.kind, text: draft.text })

type Page = (where: {
  id: { gt: bigint } | { lt: bigint }
  order: 'asc' | 'desc'
}) => Promise<{ id: bigint; payload: unknown }[]>

const eventsOf = (payload: unknown): unknown[] => {
  const events = (payload as { events?: unknown } | null)?.events
  return Array.isArray(events) ? events : []
}

/**
 * The draft a page ends on, joined with the pieces of its part journaled before `before` — the
 * row its first piece read is in (plan 101, Б8): back from there, each piece that ends where the
 * held text begins, up to the part's start. A gap, the finished event of an earlier part, or
 * draftLookBack.total rows read leave the draft as far as it is held: a viewer sees its later words.
 */
async function draftFromStart(page: Page, held: JoinedDraft, before: bigint): Promise<JoinedDraft> {
  let draft = held
  let read = 0
  let below = before
  while (read < draftLookBack.total) {
    const rows = await page({ id: { lt: below }, order: 'desc' })
    if (rows.length === 0) return draft
    for (const row of rows) {
      read += 1
      below = row.id
      const list = eventsOf(row.payload)
      for (let index = list.length - 1; index >= 0; index -= 1) {
        const parsed = agentEventSchema.safeParse(list[index])
        if (!parsed.success) continue
        const event = parsed.data
        if (event.type === FINISHED[draft.kind]) return draft
        if (event.type !== 'draft' || event.kind !== draft.kind) continue
        const from = event.from ?? 0
        if (
          from + event.text.length !== draft.start ||
          event.text.length + draft.text.length > agentOutputLimits.messageText
        )
          return draft
        draft = { ...draft, text: event.text + draft.text, start: from }
        if (from === 0) return draft
      }
      if (read >= draftLookBack.total) return draft
    }
    if (rows.length < draftLookBack.rows) return draft
  }
  return draft
}

/**
 * `task.activity`: the agent's events of one turn after the cursor, for a member of the task's
 * workspace. A row or an event that no longer reads is passed over; the cursor still moves past
 * it.
 *
 * The rows of the turn are found by `turn_id` (`task_events_turn_id_id_idx`); a journal row
 * written while its turn had no row of `task_turns` has none, and is found by the number in its
 * payload among the few such rows of the chat (`task_events_turnless_output_idx`).
 */
export async function readTurnActivity(
  db: Pick<PrismaClient, 'task' | 'taskEvent' | 'taskTurn'>,
  input: { userId: string; taskId: string; turn: number; after: string },
): Promise<TurnActivity> {
  const task = await db.task.findFirst({
    where: accessibleTask(input.userId, input.taskId),
    select: { id: true },
  })
  if (task === null) throw taskNotFound()
  const after = BigInt(input.after)
  const take = activityLimits.rows + 1
  const turn = await db.taskTurn.findUnique({
    where: { taskId_turnNo: { taskId: task.id, turnNo: input.turn } },
    select: { id: true },
  })
  const ofSource = (
    where: Prisma.TaskEventWhereInput,
    id: { gt: bigint } | { lt: bigint },
    order: 'asc' | 'desc',
    count: number,
  ) =>
    db.taskEvent.findMany({
      where: { ...where, type: 'turn.output', id },
      orderBy: { id: order },
      take: count,
      select: { id: true, payload: true },
    })
  /** Rows of the turn and its turnless rows, in `order`, at most `count`. */
  const rowsOfTurn = async (
    id: { gt: bigint } | { lt: bigint },
    order: 'asc' | 'desc',
    count: number,
  ) => {
    const [ofTurn, turnless] = await Promise.all([
      turn === null ? [] : ofSource({ turnId: turn.id }, id, order, count),
      ofSource(
        { taskId: task.id, turnId: null, payload: { path: ['turn'], equals: input.turn } },
        id,
        order,
        count,
      ),
    ])
    const sign = order === 'asc' ? 1 : -1
    return [...ofTurn, ...turnless]
      .sort((a, b) => (a.id < b.id ? -sign : a.id > b.id ? sign : 0))
      .slice(0, count)
  }
  const rows = await rowsOfTurn({ gt: after }, 'asc', take)
  let more = rows.length > activityLimits.rows
  const events: ActivityEvent[] = []
  let cursor = input.after
  let text = 0
  // What is joined of each kind's draft, and the row its first piece on this page is in.
  const held: Partial<Record<DraftKind, { draft: JoinedDraft; since: bigint }>> = {}
  // A draft stands only until the next event the page shows: it gets the last one, not each.
  let trailing: { kind: DraftKind; id: string } | null = null
  for (const row of rows.slice(0, activityLimits.rows)) {
    // A row is given whole: once a page holds enough, the next row waits for the next page.
    if (events.length >= activityLimits.events || text >= activityLimits.text) {
      more = true
      break
    }
    cursor = String(row.id)
    eventsOf(row.payload).forEach((raw, index) => {
      const parsed = agentEventSchema.safeParse(raw)
      if (!parsed.success) return
      const event = parsed.data
      if (event.type === 'draft') {
        // A piece of a part (plan 101, Б8): the page shows the part's text joined so far.
        const before = held[event.kind]
        const draft = joinDraft(before?.draft ?? null, event)
        const joined = before !== undefined && draft.start === before.draft.start
        held[event.kind] = { draft, since: joined ? before.since : row.id }
        trailing = { kind: event.kind, id: `${row.id}:${index}` }
        return
      }
      if (event.type === FINISHED.text) delete held.text
      if (event.type === FINISHED.reasoning) delete held.reasoning
      const shown = shownActivity(event)
      if (shown === null) return
      trailing = null
      events.push({ id: `${row.id}:${index}`, ...shown })
      text += textOf(shown)
    })
  }
  const ending = trailing as { kind: DraftKind; id: string } | null
  const open = ending === null ? undefined : held[ending.kind]
  if (ending !== null && open !== undefined) {
    // Its part began before this page: the text is looked for back from there.
    const draft =
      open.draft.start === 0
        ? open.draft
        : await draftFromStart(
            ({ id, order }) => rowsOfTurn(id, order, draftLookBack.rows),
            open.draft,
            open.since,
          )
    // Words without their start may be the middle of a result object: only a thought is shown so.
    const shown = draft.start === 0 || draft.kind === 'reasoning' ? shownDraft(draft) : null
    if (shown !== null) events.push({ id: ending.id, ...shown })
  }
  return { events, cursor, more }
}
