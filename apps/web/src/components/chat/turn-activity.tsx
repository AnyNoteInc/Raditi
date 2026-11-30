'use client'

import { artifactToolLine } from '@repo/domain/artifacts'
import { todoListReadsRussian, todoProgressOf, todoStepKey } from '@repo/domain/tasks/agent-todo'
import { fontFamilies } from '@repo/ui/theme/tokens'
import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import Typography from '@mui/material/Typography'
import { useId, useLayoutEffect, useRef, useState } from 'react'

import { AppIcon, type AppIconName } from '@/components/application/app-icon'
import { motionMs, radius } from '@/lib/look'

import { useChatThinking, useTurnAtWorkShown } from './chat-details'
import { CommandBlock } from './command-block'
import { activityText, todoText } from './chat-texts'
import type { ActivityEvent } from './chat-types'
import { TodoList, todoStepOf } from './todo-card'
import { useTurnActivity, type ActivityState } from './use-turn-activity'

// «Ход работы» (owner's decision of 26.10.2026): everything the agent wrote, ran and changed in a
// turn, in the order it came. What the agent wrote is set as text — never markup; commands,
// names of tools and paths in the monospace face, as the agent gave them. What the model thought
// is set apart from what the agent said: it is raw and often English, and no answer of the agent.
// A live turn shows it as it comes, with what the agent is writing now (owner's request of
// 09.11.2026) unless the viewer hid them; a finished one only for a viewer who asked (`/thinking`,
// docs/plan/61, К32). The agent's plan of its work is no thought: a line for each step it moved
// to, whatever `/thinking` says (docs/plan/89-agent-todos.md, ТД8).

const thought = {
  m: 0,
  fontSize: '0.8125rem',
  lineHeight: 1.55,
  color: 'text.secondary',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
} as const

/** One line of it in sight, three once the viewer opens it; the rest scrolls inside the box. */
const thoughtBox = (open: boolean) =>
  ({
    ...thought,
    maxHeight: open ? 'calc(3 * 1.55em)' : '1.55em',
    overflowY: open ? 'auto' : 'hidden',
    overscrollBehavior: 'contain',
    cursor: 'pointer',
    pr: 0.5,
    borderRadius: 0.5,
    transition: `max-height ${motionMs(160)} ease`,
    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
    '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
  }) as const

const gentle = (): ScrollBehavior =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth'

/**
 * What the model thought: one line that flies on to the newest words as they come, opened by a
 * click or a key into three lines that scroll. Opened, it follows the end only while the viewer
 * has not scrolled up to read an earlier part.
 */
function Thought({ text, following = false }: { text: string; following?: boolean }) {
  const box = useRef<HTMLParagraphElement>(null)
  const atEnd = useRef(true)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const node = box.current
    if (!node || !following || (open && !atEnd.current)) return
    const top = node.scrollHeight
    if (typeof node.scrollTo === 'function') node.scrollTo({ top, behavior: gentle() })
    else node.scrollTop = top
  }, [text, following, open])
  const toggle = () => {
    atEnd.current = true
    setOpen((was) => !was)
  }
  return (
    <Typography
      ref={box}
      sx={thoughtBox(open)}
      role="button"
      tabIndex={0}
      aria-expanded={open}
      aria-label={open ? activityText.reasoningClose : activityText.reasoningOpen}
      onClick={() => {
        // Selecting a part of it to copy is not a click on it.
        if (window.getSelection()?.toString()) return
        toggle()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        toggle()
      }}
      onScroll={(event) => {
        const node = event.currentTarget
        atEnd.current = node.scrollHeight - node.scrollTop - node.clientHeight < 4
      }}
    >
      {text}
    </Typography>
  )
}

const said = {
  m: 0,
  fontSize: '0.875rem',
  lineHeight: 1.6,
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
} as const

const mono = {
  fontFamily: fontFamilies.mono,
  fontSize: '0.8125rem',
  lineHeight: 1.55,
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
} as const

/** A line of an event: its sign, its label, what it was about and how it ended. */
function Label({
  icon,
  text,
  subject,
  outcome,
  failed = false,
}: {
  icon: AppIconName
  text: string
  /** The agent's own name of it: a tool, a path. */
  subject?: string
  outcome?: string | null
  failed?: boolean
}) {
  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '2px 8px',
        color: 'text.secondary',
        fontSize: '0.8125rem',
        minWidth: 0,
        '& > svg': { flex: 'none' },
      }}
    >
      <AppIcon name={icon} size={14} />
      <span>{text}</span>
      {subject === undefined ? null : (
        <Box component="code" sx={{ ...mono, color: 'text.primary' }}>
          {subject}
        </Box>
      )}
      {outcome ? (
        <Box component="span" sx={{ color: failed ? 'error.main' : 'text.secondary' }}>
          · {outcome}
        </Box>
      ) : null}
    </Box>
  )
}

/**
 * What a line is known by across reads. A draft — what the agent is writing now — comes again
 * under the id of a newer journal row each time it grows, and a line keyed by it would be built
 * anew at every poll: a thought the viewer opened would close, and scroll from its first word.
 * The one draft on the screen keeps its place while it is the same kind of draft.
 */
const lineKey = (event: ActivityEvent) =>
  event.type === 'draft' ? `draft:${event.kind}` : event.id

type TodoListEvent = Extract<ActivityEvent, { type: 'todo_list' }>

/** An item in the line of a plan: 80 characters at most, cut between whole characters. */
function clipItem(text: string): string {
  const chars = Array.from(text)
  return chars.length <= 80 ? text : `${chars.slice(0, 79).join('').trimEnd()}…`
}

/**
 * The agent's plan as it stood at that moment (docs/plan/89-agent-todos.md, ТД8): one line with
 * the count, opened by a press into the list. A list not in Russian is told by its count alone.
 */
function TodoSnapshot({ event }: { event: TodoListEvent }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const progress = todoProgressOf(event)
  const russian = todoListReadsRussian(event.items)
  if (event.items.length === 0) return <Label icon="runs" text={todoText.activityCleared} />
  const label = progress.abandoned
    ? todoText.activityAbandoned
    : russian
      ? todoText.activity(
          progress.done,
          progress.total,
          progress.current === null ? null : clipItem(event.items[progress.current]!.text),
        )
      : todoText.activityStep(todoStepOf(progress), progress.total)
  if (!russian) return <Label icon="runs" text={label} />
  return (
    <Box sx={{ display: 'grid', gap: 0.5, minWidth: 0 }}>
      <ButtonBase
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((was) => !was)}
        sx={{
          justifySelf: 'start',
          justifyContent: 'flex-start',
          gap: 1,
          minHeight: 24,
          borderRadius: radius(6),
          color: 'text.secondary',
          fontSize: '0.8125rem',
          textAlign: 'left',
          '& > svg': { flex: 'none' },
          '&:hover': { color: 'text.primary' },
          '&:focus-visible': {
            outline: '2px solid',
            outlineColor: 'primary.main',
            outlineOffset: 2,
          },
        }}
      >
        <AppIcon name="runs" size={14} />
        <span>{label}</span>
        <Box
          component="span"
          aria-hidden
          sx={{ display: 'flex', transform: open ? 'rotate(180deg)' : 'none' }}
        >
          <AppIcon name="down" size={14} />
        </Box>
      </ButtonBase>
      <Box id={listId} sx={{ display: open ? 'block' : 'none', pl: 0.25 }}>
        <TodoList list={event} mode="snapshot" />
      </Box>
    </Box>
  )
}

/**
 * The plans of a turn worth a line each: a list that kept the count and the item at work of the
 * one before it is the same step for the client (ТД8); an emptied list gets its own line (§7).
 */
function withoutRepeatedPlans(events: readonly ActivityEvent[]): ActivityEvent[] {
  let step: string | null = null
  return events.filter((event) => {
    if (event.type !== 'todo_list') return true
    const key = planLineKey(event)
    if (key === step) return false
    step = key
    return true
  })
}

/**
 * What the line of a plan tells the client (its words name the item at work of a list in Russian):
 * the count and the item at work of a list in Russian,
 * the count alone of a list told by its count (ТД11), nothing more of an emptied one.
 */
function planLineKey(event: TodoListEvent): string {
  if (event.items.length === 0) return 'cleared'
  if (todoListReadsRussian(event.items)) return todoStepKey(event)
  const progress = todoProgressOf(event)
  return `${progress.abandoned ? 'abandoned' : 'count'}:${progress.done}/${progress.total}`
}

function ActivityLine({ event }: { event: ActivityEvent }) {
  switch (event.type) {
    case 'message':
      return <Typography sx={said}>{event.text}</Typography>
    case 'reasoning':
      return (
        <Box sx={{ display: 'grid', gap: 0.5, minWidth: 0 }}>
          <Label icon="brain" text={activityText.reasoning} />
          <Thought text={event.text} />
        </Box>
      )
    case 'draft':
      if (event.kind === 'text') return <Typography sx={said}>{event.text}</Typography>
      return (
        <Box sx={{ display: 'grid', gap: 0.5, minWidth: 0 }} aria-live="polite">
          <Label
            icon={event.kind === 'reasoning' ? 'brain' : 'chat'}
            text={event.kind === 'reasoning' ? activityText.thinkingNow : activityText.answering}
          />
          {event.kind === 'reasoning' ? (
            <Thought text={event.text} following />
          ) : (
            <Typography sx={said}>{event.text}</Typography>
          )}
        </Box>
      )
    case 'command':
      return <CommandBlock event={event} />
    case 'tool_call': {
      // A tool of artifacts says what it does in the client's words (docs/plan/88, 88.8).
      const line = artifactToolLine(event.tool)
      return (
        <Label
          icon={event.ok ? 'check' : 'warning'}
          text={line ?? activityText.tool}
          {...(line ? {} : { subject: event.tool })}
          outcome={activityText.toolDone(event.ok)}
          failed={!event.ok}
        />
      )
    }
    case 'file_change':
      return <Label icon="file" text={activityText.file[event.change]} subject={event.path} />
    case 'todo_list':
      return <TodoSnapshot event={event} />
    case 'question':
      return (
        <Box sx={{ display: 'grid', gap: 0.5 }}>
          <Label icon="chat" text={activityText.question} />
          <Typography
            sx={{
              m: 0,
              fontSize: '0.875rem',
              lineHeight: 1.6,
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
            }}
          >
            {event.text}
          </Typography>
          {event.options.length > 0 ? (
            <Box component="ul" sx={{ m: 0, pl: 2.5, fontSize: '0.875rem' }}>
              {event.options.map((option, index) => (
                <li key={index}>{option}</li>
              ))}
            </Box>
          ) : null}
        </Box>
      )
  }
}

/**
 * The events of a turn. While the turn is `live` they stand in the feed itself, one after another,
 * and the feed follows them as a chat does (owner's request of 09.11.2026: «когда идет вывод
 * выводи не в области, а в области вывода», the way Claude and Codex show it). A finished turn
 * keeps them in a block of bounded height that scrolls, under «Агент работал …».
 */
export function TurnActivityView({
  state,
  live,
  thinking = false,
}: {
  state: ActivityState
  live: boolean
  /** The viewer's choice: what the model thought stands among the events. */
  thinking?: boolean
}) {
  // A draft of a turn that has ended is what it was writing when it stopped: its finished
  // events say the rest. A thought, finished or being written, only for `thinking`.
  const shown = withoutRepeatedPlans(state.events).filter(
    (event) =>
      (thinking ||
        (event.type !== 'reasoning' && !(event.type === 'draft' && event.kind === 'reasoning'))) &&
      (live || event.type !== 'draft'),
  )
  const count = shown.length
  let status: string | null = null
  if (!state.read) status = state.failed ? activityText.failed : activityText.loading
  else if (state.failed) status = activityText.failed
  else if (state.more) status = activityText.more
  // Nothing written yet says nothing (owner's request of 14.11.2026): the line under the work
  // shows the agent is at it.
  else if (count === 0 && !live) return null
  const lines = (
    <>
      {shown.map((event) => (
        <ActivityLine key={lineKey(event)} event={event} />
      ))}
      {status ? (
        <Typography sx={{ fontSize: '0.8125rem', color: 'text.secondary' }}>{status}</Typography>
      ) : null}
    </>
  )
  if (live)
    return (
      <Box
        role="region"
        aria-label={activityText.title}
        data-activity="live"
        sx={{ display: 'grid', alignContent: 'start', gap: 1.25, color: 'text.primary' }}
      >
        {lines}
      </Box>
    )
  return (
    <Box
      role="region"
      aria-label={activityText.title}
      // The block scrolls: it can be reached and scrolled from the keyboard.
      tabIndex={0}
      sx={{
        maxHeight: { xs: 320, md: 420 },
        overflowY: 'auto',
        overscrollBehavior: 'contain',
        display: 'grid',
        alignContent: 'start',
        gap: 1.25,
        px: 1.5,
        py: 1.25,
        border: 1,
        borderColor: 'divider',
        borderRadius: radius(12),
        color: 'text.primary',
        '&:focus-visible': { outline: '2px solid', outlineColor: 'text.primary', outlineOffset: 2 },
      }}
    >
      {lines}
    </Box>
  )
}

/** «Ход работы» of one turn of a dialog, read from the server. */
export function TurnActivity({
  taskId,
  turn,
  live,
}: {
  taskId: string
  turn: number
  live: boolean
}) {
  const state = useTurnActivity(taskId, turn, live)
  const thoughts = useChatThinking()
  useTurnAtWorkShown(live)
  return (
    <TurnActivityView
      state={state}
      live={live}
      thinking={live ? thoughts.live : thoughts.thinking}
    />
  )
}
