import process from 'node:process'

import { createPrismaClient, dbConfigFromEnv, Prisma, type PrismaClient } from '@repo/db'
import { appEnvSchema, type Env } from '@repo/domain'
import { z } from 'zod'

import { auditCallsOf, turnAuditOf, type TurnAuditOutcome } from './turn-audit.ts'

// The operator's post-mortem of a task's turns (docs/plan/101-harness-reliability.md, С6, ОН17),
// mode A — the database only: the journal without drafts, token_usage, the calls of the gateway,
// the web searches and the refused writes in artifacts, as one timeline in UTC. Read only. No Nest
// application, no `.env` discovery: APP_ENV and DATABASE_URL come from the command. It runs from
// its TypeScript source: no decorators, no parameter properties, no enum.
//
// Mode B — opening the turn's encrypted snapshot (full tool inputs and outputs) — is not
// implemented: it waits for the owner's rules of an operator opening a snapshot (plan 101, §7).

type Write = (text: string) => void

export const POSTMORTEM_HELP = `Разбор хода по данным БД (план 101, С6, режим A).

  pnpm --filter core turn:postmortem <task-id> [--turn N] [--text] [--json]

  <task-id>  задача (uuid)
  --turn N   только ход N
  --text     показывать начало сообщений, мыслей и команд (по умолчанию — только длина)
  --json     факты целиком в JSON вместо хронологии, с текстами: только вместе с --text

Читает только БД (DATABASE_URL, APP_ENV): журнал хода без черновиков, token_usage, llm_calls,
web_search_calls и отказы artifact_ops. Время — UTC.
Режим B (вскрытие зашифрованного снимка хода) не реализован: нужен регламент владельца.
`

const argsSchema = z.object({
  taskId: z.uuid(),
  turn: z.coerce.number().int().positive().max(999_999).optional(),
  text: z.boolean(),
  json: z.boolean(),
})
export type PostmortemArgs = z.output<typeof argsSchema>

/** null — the help was asked for. */
export function postmortemArgs(args: readonly string[]): PostmortemArgs | null {
  const rest = args.filter((arg) => arg !== '--')
  if (rest.includes('--help') || rest.includes('-h')) return null
  let taskId: string | undefined
  let turn: string | undefined
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]!
    if (arg === '--turn') turn = rest[(i += 1)]
    else if (arg === '--task') taskId = rest[(i += 1)]
    else if (!arg.startsWith('--')) taskId ??= arg
    else if (arg !== '--text' && arg !== '--json') throw new Error(`Неизвестный ключ ${arg}.`)
  }
  const parsed = argsSchema.safeParse({
    taskId,
    turn,
    text: rest.includes('--text'),
    json: rest.includes('--json'),
  })
  if (!parsed.success) throw new Error('Укажите id задачи (uuid) и, если нужно, --turn N.')
  // The facts carry the texts of the turn whole: never printed without the operator asking.
  if (parsed.data.json && !parsed.data.text)
    throw new Error('--json выводит тексты хода целиком: добавьте --text.')
  return parsed.data
}

/** Everything the report is made of, read before it is made. */
export interface PostmortemFacts {
  task: { id: string; status: string; attempt: number; createdAt: Date } | null
  turns: {
    id: string
    turnNo: number
    status: string
    driver: string
    startedAt: Date | null
    finishedAt: Date | null
    failureReason: string | null
  }[]
  events: { id: bigint; turnId: string | null; type: string; createdAt: Date; payload: unknown }[]
  usage: {
    turnId: string | null
    occurredAt: Date
    inputUncached: number
    cacheRead: number
    output: number
    reasoning: number
    costRub: string
    estimated: boolean
  }[]
  calls: {
    turnNo: number
    startedAt: Date
    finishedAt: Date | null
    route: string
    state: string
    upstreamStatus: number | null
    signal: string | null
    signalCode: string | null
  }[]
  searches: { turnNo: number; createdAt: Date; status: string | null; latencyMs: number | null }[]
  refusals: {
    turnNo: number | null
    createdAt: Date
    kind: string
    result: string
    refusal: string | null
  }[]
}

export async function readPostmortemFacts(
  db: Pick<PrismaClient, '$queryRaw'>,
  taskId: string,
): Promise<PostmortemFacts> {
  const [task] = await db.$queryRaw<NonNullable<PostmortemFacts['task']>[]>`
    SELECT id::text, status::text, attempt, created_at AS "createdAt"
    FROM tasks WHERE id = ${taskId}::uuid`
  const turns = await db.$queryRaw<PostmortemFacts['turns']>`
    SELECT id::text, turn_no AS "turnNo", status::text, driver_id AS driver,
      started_at AS "startedAt", finished_at AS "finishedAt",
      left(failure_reason, 300) AS "failureReason"
    FROM task_turns WHERE task_id = ${taskId}::uuid ORDER BY turn_no`
  // Drafts left out in SQL: they are most of turn.output and only repeat what the parts became.
  const events = await db.$queryRaw<PostmortemFacts['events']>`
    SELECT id, turn_id::text AS "turnId", type, created_at AS "createdAt",
      CASE WHEN type = 'turn.output' AND jsonb_typeof(payload->'events') = 'array'
        THEN jsonb_build_object('events', jsonb_path_query_array(payload->'events',
          '$[*] ? (@.type != "draft")'))
        WHEN type = 'turn.lifecycle'
        THEN jsonb_strip_nulls(jsonb_build_object('phase', payload->'phase',
          'reason', payload->'reason', 'outcome', payload->'outcome', 'exit', payload->'exit',
          'epoch', payload->'fence'->'epoch'))
        ELSE payload END AS payload
    FROM task_events WHERE task_id = ${taskId}::uuid ORDER BY id`
  const usage = await db.$queryRaw<PostmortemFacts['usage']>`
    SELECT COALESCE(u.turn_id, tt.id)::text AS "turnId", u.occurred_at AS "occurredAt",
      u.input_uncached_tokens AS "inputUncached", u.cache_read_tokens AS "cacheRead",
      u.output_tokens AS output, u.reasoning_tokens AS reasoning, u.cost_rub::text AS "costRub",
      u.estimated
    FROM token_usage u
    LEFT JOIN llm_keys k ON k.id = u.key_id
    LEFT JOIN task_turns tt ON tt.task_id = k.task_id AND tt.turn_no = k.turn_no
    WHERE u.task_id = ${taskId}::uuid ORDER BY u.occurred_at`
  const calls = await db.$queryRaw<PostmortemFacts['calls']>`
    SELECT k.turn_no AS "turnNo", c.started_at AS "startedAt", c.finished_at AS "finishedAt",
      c.route, c.state::text, c.upstream_status AS "upstreamStatus", c.signal,
      c.signal_code AS "signalCode"
    FROM llm_keys k JOIN llm_calls c ON c.key_id = k.id
    WHERE k.task_id = ${taskId}::uuid ORDER BY c.started_at`
  const searches = await db.$queryRaw<PostmortemFacts['searches']>`
    SELECT turn_no AS "turnNo", created_at AS "createdAt", status, latency_ms AS "latencyMs"
    FROM web_search_calls WHERE task_id = ${taskId}::uuid ORDER BY created_at`
  const refusals = await db.$queryRaw<PostmortemFacts['refusals']>`
    SELECT turn_no AS "turnNo", created_at AS "createdAt", kind, result, refusal
    FROM artifact_ops
    WHERE task_id = ${taskId}::uuid AND (result IN ('refused', 'dropped') OR refusal IS NOT NULL)
    ORDER BY created_at`
  return { task: task ?? null, turns, events, usage, calls, searches, refusals }
}

const time = (at: Date) => at.toISOString().slice(11, 19)
const num = (n: number) => n.toLocaleString('ru-RU').replaceAll(' ', ' ')
const rub = (text: string) => `${new Prisma.Decimal(text).toFixed(2)} ₽`
const span = (from: Date, to: Date | null) => {
  if (!to) return '…'
  const s = Math.round((to.getTime() - from.getTime()) / 1000)
  return s >= 60 ? `${Math.floor(s / 60)} мин ${s % 60} с` : `${s} с`
}

const eventSchema = z.looseObject({ type: z.string() })

function clip(text: string, show: boolean): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  if (!show) return `(${num(text.length)} зн.)`
  return oneLine.length > 160 ? `${oneLine.slice(0, 160)}… (${num(text.length)} зн.)` : oneLine
}

/** One agent event of turn.output as a line of the timeline; null — nothing worth a line. */
function agentEventLine(raw: unknown, showText: boolean): string | null {
  const parsed = eventSchema.safeParse(raw)
  if (!parsed.success) return 'event   (не по схеме)'
  const event = parsed.data as Record<string, unknown> & { type: string }
  const str = (key: string) => (typeof event[key] === 'string' ? (event[key] as string) : '')
  switch (event.type) {
    case 'tool_call': {
      const parts = [`tool    ${str('tool')}`, event.ok === false ? 'ok=false' : 'ok']
      if (event.code) parts.push(`code=${str('code')}`)
      if (typeof event.durationMs === 'number')
        parts.push(`${(event.durationMs / 1000).toFixed(1)} с`)
      if (event.host) parts.push(`host=${str('host')}`)
      return parts.join(' ')
    }
    case 'command':
      return `command exit=${String(event.exitCode)} ${clip(str('command'), showText)}`
    case 'message':
      return `message ${clip(str('text'), showText)}`
    case 'reasoning':
      return `think   ${clip(str('text'), showText)}`
    case 'file_change':
      return `file    ${str('change')} ${showText ? str('path') : ''}`.trimEnd()
    case 'todo_list': {
      const items = Array.isArray(event.items) ? event.items : []
      return `todo    ${items.length} пунктов`
    }
    case 'question':
      return `question ${clip(str('text'), showText)}`
    case 'failed':
      return `failed  ${clip(str('reason'), true)}`
    case 'started':
    case 'completed':
      return `agent   ${event.type}`
    case 'usage':
      return null
    default:
      return `event   ${event.type}`
  }
}

interface Line {
  at: Date
  order: number
  text: string
}

/** Pure: the report as lines of text. */
export function postmortemText(facts: PostmortemFacts, args: PostmortemArgs): string[] {
  const out: string[] = []
  if (!facts.task) return [`Задача ${args.taskId} не найдена.`]
  const { task } = facts
  out.push(
    `Задача ${task.id}: ${task.status}, попытка ${task.attempt}, создана ${task.createdAt.toISOString()}`,
  )
  const turns = facts.turns.filter((turn) => args.turn === undefined || turn.turnNo === args.turn)
  if (turns.length === 0) out.push('Ходов нет.')
  for (const turn of turns) {
    out.push('')
    out.push(
      `── Ход ${turn.turnNo} (${turn.id}): ${turn.status}, ${turn.driver}` +
        (turn.startedAt
          ? `, ${time(turn.startedAt)} → ${turn.finishedAt ? time(turn.finishedAt) : '…'} (${span(turn.startedAt, turn.finishedAt)})`
          : ''),
    )
    if (turn.failureReason) out.push(`   причина: ${turn.failureReason}`)
    const lines: Line[] = []
    const push = (at: Date, order: number, text: string) => lines.push({ at, order, text })
    const events = facts.events.filter((event) => event.turnId === turn.id)
    const toolCalls: unknown[] = []
    let storedAudit: unknown = null
    for (const event of events) {
      const payload = (event.payload ?? {}) as Record<string, unknown>
      if (event.type === 'turn.output') {
        const list = Array.isArray(payload.events) ? (payload.events as unknown[]) : []
        for (const raw of list) {
          const parsed = eventSchema.safeParse(raw)
          if (parsed.success && parsed.data.type === 'tool_call') {
            const call = parsed.data as Record<string, unknown>
            toolCalls.push({
              tool: call.tool,
              ok: call.ok,
              code: call.code,
              fetched: call.host !== undefined,
            })
          }
          const line = agentEventLine(raw, args.text)
          if (line) push(event.createdAt, 1, line)
        }
      } else if (event.type === 'turn.lifecycle') {
        const extra = ['reason', 'outcome']
          .filter((key) => payload[key] !== undefined)
          .map((key) => `${key}=${String(payload[key])}`)
        if (payload.exit) extra.push(`exit=${JSON.stringify(payload.exit)}`)
        push(event.createdAt, 0, `phase   ${String(payload.phase)} ${extra.join(' ')}`.trimEnd())
      } else if (event.type === 'turn.audit') {
        storedAudit = payload
      } else {
        push(event.createdAt, 2, `row     ${event.type}`)
      }
    }
    const usage = facts.usage.filter((row) => row.turnId === turn.id)
    usage.forEach((row, index) => {
      const ctx = row.cacheRead + row.inputUncached
      push(
        row.occurredAt,
        1,
        `model   #${index + 1} ctx ${num(ctx)} (кэш ${num(row.cacheRead)}) → вывод ${num(row.output)}` +
          ` (мысли ${num(row.reasoning)}) ${rub(row.costRub)}${row.estimated ? ' оценка' : ''}`,
      )
    })
    for (const call of facts.calls.filter((row) => row.turnNo === turn.turnNo))
      // A call that went well is already the model line of its usage.
      if (call.state !== 'completed' || call.signal || (call.upstreamStatus ?? 200) >= 400)
        push(
          call.startedAt,
          1,
          `gateway ${call.route} ${call.state} upstream=${call.upstreamStatus ?? '—'}` +
            `${call.signal ? ` signal=${call.signal}` : ''}` +
            `${call.signalCode ? ` code=${call.signalCode}` : ''} (${span(call.startedAt, call.finishedAt)})`,
        )
    for (const search of facts.searches.filter((row) => row.turnNo === turn.turnNo))
      push(
        search.createdAt,
        1,
        `search  ${search.status ?? 'не завершён'}${search.latencyMs !== null ? ` ${search.latencyMs} мс` : ''}`,
      )
    for (const op of facts.refusals.filter((row) => row.turnNo === turn.turnNo))
      push(
        op.createdAt,
        1,
        `artifact ${op.kind} ${op.result}${op.refusal ? ` refusal=${op.refusal}` : ''}`,
      )
    lines.sort((a, b) => a.at.getTime() - b.at.getTime() || a.order - b.order)
    for (const line of lines) out.push(`[${time(line.at)}] ${line.text}`)

    const outcome: TurnAuditOutcome = turn.status === 'completed' ? 'completed' : 'failed'
    // Decimal, never a float (CLAUDE.md, rule 8): the same sum the stored audit carries.
    const cost = usage.reduce((sum, row) => sum.plus(row.costRub), new Prisma.Decimal(0))
    const audit = turnAuditOf({
      turn: turn.turnNo,
      outcome,
      usage: {
        steps: usage.length,
        maxContext: Math.max(0, ...usage.map((row) => row.cacheRead + row.inputUncached)),
        outputTokens: usage.reduce((sum, row) => sum + row.output, 0),
        reasoningTokens: usage.reduce((sum, row) => sum + row.reasoning, 0),
        costRub: usage.length === 0 ? null : cost.toFixed(10),
      },
      calls: auditCallsOf(toolCalls),
    })
    out.push(
      `   итог: шагов ${audit.steps}, max_ctx ${num(audit.maxContext)}, вывод ${num(audit.outputTokens)}` +
        ` (мысли ${num(audit.reasoningTokens)}), ${audit.costRub ? rub(audit.costRub) : '—'}`,
    )
    out.push(
      `   инструменты: ${audit.toolCalls}, плохих ${audit.badCalls}, самая длинная серия ${audit.longestBadRun};` +
        ` исследование ${audit.researchFailed} из ${audit.researchCalls} неудачно` +
        (audit.researchFailedShare === null
          ? ''
          : ` (${Math.round(audit.researchFailedShare * 100)}%)`),
    )
    const codes = Object.entries(audit.codes)
    if (codes.length > 0) out.push(`   коды: ${codes.map(([c, n]) => `${c}×${n}`).join(', ')}`)
    out.push(`   turn.audit: ${storedAudit ? 'записан' : 'нет'}`)
  }
  return out
}

export async function runTurnPostmortem(
  args: readonly string[],
  env: Env = process.env,
  write: Write = (text) => void process.stdout.write(text),
): Promise<void> {
  const parsed = postmortemArgs(args)
  if (!parsed) return write(POSTMORTEM_HELP)
  if (!appEnvSchema.safeParse(env.APP_ENV).success)
    throw new Error('Задайте APP_ENV: development, test или production.')
  const prisma = createPrismaClient({ ...dbConfigFromEnv(env), log: [] })
  try {
    const facts = await readPostmortemFacts(prisma, parsed.taskId)
    if (parsed.json)
      write(
        `${JSON.stringify(facts, (_key, value: unknown) => (typeof value === 'bigint' ? String(value) : value), 2)}\n`,
      )
    else for (const line of postmortemText(facts, parsed)) write(`${line}\n`)
  } finally {
    await prisma.$disconnect().catch(() => undefined)
  }
}
