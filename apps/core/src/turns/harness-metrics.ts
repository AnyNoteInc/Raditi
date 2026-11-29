import { writeFile } from 'node:fs/promises'
import process from 'node:process'

import { createPrismaClient, dbConfigFromEnv, Prisma, type PrismaClient } from '@repo/db'
import { appEnvSchema, type Env } from '@repo/domain'
import { z } from 'zod'

// The operator's metrics of the harness after a release (docs/plan/106-harness-followups.md, Н5,
// НР3; the metrics М1–М9 of docs/plan/101-harness-reliability.md, appendix А §6.1): the same
// numbers for a window before a date and a window after one, side by side with the change. Read
// only — one REPEATABLE READ, READ ONLY transaction with a statement timeout — and aggregates
// only: no task, turn, user or workspace id and no text of a turn reaches the output. Turns of
// chats only (`tasks.kind = 'chat'`), except М9, which also prices the audit of claims. No Nest
// application, no `.env` discovery: APP_ENV and DATABASE_URL come from the command. It runs from
// its TypeScript source: no decorators, no parameter properties, no enum.
//
// What each window reads:
//  - М1, М4 (per turn) — the turn keys issued in the window (`llm_keys.issued_at`), their
//    `token_usage` and `web_search_calls`; a pass of a turn is one key.
//  - М2, М3, М5, М7 — the turns started in the window (`task_turns.started_at`) and their journal.
//  - М4 (statuses) — `web_search_calls.created_at`; М6 — turns completed in the window
//    (`task_turns.finished_at`); М9 — `token_usage.occurred_at`.
// М8 is not in the database (the text of tool answers is not stored): the stand `verify:artifacts`.

type Write = (text: string) => void
type Db = Pick<PrismaClient, '$queryRaw'>

export const HARNESS_METRICS_HELP = `Метрики обвязки до и после выкладки (план 106, Н5; план 101, прил. А §6.1).

  pnpm --filter core harness:metrics -- --before <дата> --after <дата> [--days 14] [--json файл|-]
  (в образе: node scripts/harness-metrics.mjs …)

  --before <дата>    конец окна «до»: [дата − days, дата)
  --after <дата>     начало окна «после»: [дата, дата + days), но не позже текущего момента
  --days N           длина окна в днях, 1–90 (по умолчанию 14)
  --json <файл|->    записать все числа в JSON (- — в stdout вместо таблицы)
  --cap-before N     лимит поиска на ход в окне «до» (по умолчанию 3)
  --cap-after N      лимит поиска на ход в окне «после» (по умолчанию 10)
  --timeout N        предел одного запроса, секунд (по умолчанию 120)

Дата — YYYY-MM-DD (полночь UTC) или ISO-время с поясом. Обычно --before и --after — дата выкладки.
Читает только БД (DATABASE_URL, APP_ENV) одной транзакцией READ ONLY. В выводе только числа:
ни id задач, ни id людей, ни текстов. Ходы — только чатов (tasks.kind = chat); М9 считает и аудит.

  М1  цена, шаги (вызовы модели) и наибольший контекст хода по группам поиска:
      no_search, under_cap, at_cap (поисков ≥ лимита окна или отказ refused_turn)
  М2  доля плохих вызовов (ok = false или есть code) по инструментам и коды; доля read_page
      среди чтений страниц (read_page + webfetch)
  М3  самая длинная серия плохих вызовов за ход: доля ходов с серией ≥ 5
  М4  web_search_calls по статусам; refused_turn на ход
  М5  время до первого вызова инструмента и рассуждения первого шага: медиана, p90
  М6  строки feed.facts (без claims и с claims) на 100 законченных ходов; ходы, где итог
      говорит «первоисточник / проверил все…», а строка платформы есть
  М7  объём turn.output (байты, доля черновиков) на ход и за день
  М9  доля чтения кэша во входе; расход на аудит утверждений (kind = claims_audit), ₽ в день
  М8  в БД не видна: стенд verify:artifacts (problems === 0)
`

const DAY_MS = 86_400_000
/** The words of an answer that claim a check the facts row says was not made (plan 101, М6). */
export const OVERCLAIM_PATTERN =
  '(первоисточник|в[её]рстк\\S* провер|провер\\S* (кажд|все)|массов\\S* исследова)'
/** The longest run of bad calls in a turn from which the turn is a dead end (plan 101, М3). */
export const DEAD_END_RUN = 5
/** Tools that read a page: the share of the platform's reader among them (plan 101, М2). */
const PAGE_READERS = ['read_page', 'webfetch'] as const

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/u)
  .transform((text) => new Date(text.length === 10 ? `${text}T00:00:00.000Z` : text))
  .refine((date) => !Number.isNaN(date.getTime()))

const argsSchema = z.object({
  before: dateSchema,
  after: dateSchema,
  days: z.coerce.number().int().min(1).max(90).default(14),
  json: z.string().min(1).optional(),
  capBefore: z.coerce.number().int().min(1).max(100).default(3),
  capAfter: z.coerce.number().int().min(1).max(100).default(10),
  timeout: z.coerce.number().int().min(5).max(3600).default(120),
})
export type HarnessMetricsArgs = z.output<typeof argsSchema>

const VALUE_KEYS = {
  '--before': 'before',
  '--after': 'after',
  '--days': 'days',
  '--json': 'json',
  '--cap-before': 'capBefore',
  '--cap-after': 'capAfter',
  '--timeout': 'timeout',
} as const

/** null — the help was asked for. */
export function harnessMetricsArgs(args: readonly string[]): HarnessMetricsArgs | null {
  const rest = args.filter((arg) => arg !== '--')
  if (rest.includes('--help') || rest.includes('-h')) return null
  const raw: Record<string, string | undefined> = {}
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]!
    const key = VALUE_KEYS[arg as keyof typeof VALUE_KEYS]
    if (key === undefined) throw new Error(`Неизвестный ключ ${arg}.`)
    const value = rest[(i += 1)]
    if (value === undefined) throw new Error(`Ключу ${arg} нужно значение.`)
    raw[key] = value
  }
  const parsed = argsSchema.safeParse(raw)
  if (!parsed.success)
    throw new Error(
      'Укажите --before и --after датой (YYYY-MM-DD или ISO-время с поясом); --days — 1–90; --help — справка.',
    )
  if (parsed.data.after < parsed.data.before)
    throw new Error('--after раньше --before: окна «до» и «после» пересекаются.')
  return parsed.data
}

export interface MetricsWindow {
  from: Date
  to: Date
  /** The length of the window in days, after the window «after» is cut at now. */
  days: number
  /** The search cap per turn in this window. */
  cap: number
}

/** The two windows; «after» ends at `now` at the latest. */
export function metricsWindows(
  args: HarnessMetricsArgs,
  now: Date,
): { before: MetricsWindow; after: MetricsWindow } {
  const span = args.days * DAY_MS
  const afterTo = new Date(Math.min(args.after.getTime() + span, now.getTime()))
  if (afterTo <= args.after) throw new Error('Окно «после» ещё не началось: --after в будущем.')
  const window = (from: Date, to: Date, cap: number): MetricsWindow => ({
    from,
    to,
    days: (to.getTime() - from.getTime()) / DAY_MS,
    cap,
  })
  return {
    before: window(new Date(args.before.getTime() - span), args.before, args.capBefore),
    after: window(args.after, afterTo, args.capAfter),
  }
}

// ── The rows the database gives ──────────────────────────────────────────────────────────────

export interface SearchGroupRow {
  grp: string
  turns: number
  medRub: string | null
  p90Rub: string | null
  totalRub: string | null
  avgCalls: number | null
  medCalls: number | null
  p90Calls: number | null
  medCtx: number | null
  p90Ctx: number | null
  searches: number
  refusedTurn: number
}
export interface ToolCodeRow {
  tool: string
  code: string
  calls: number
  failed: number
}
export interface RunRow {
  longest: number
  turns: number
}
export interface StatusRow {
  status: string
  n: number
}
export interface FirstStepRow {
  turns: number
  withTool: number
  medSecs: number | null
  p90Secs: number | null
  medReasoning: number | null
  p90Reasoning: number | null
}
export interface FactsRow {
  completed: number
  factsRows: number
  claimsRows: number
  layoutRows: number
  sourcesRows: number
  overclaimTurns: number
}
export interface ClaimKindRow {
  kind: string
  n: number
}
export interface OutputRow {
  rows: number
  turns: number
  bytes: number
  draftBytes: number
  offloaded: number
}
export interface UsageRow {
  kind: string
  calls: number
  cacheRead: number
  inputUncached: number
  cacheWrite: number
  output: number
  rub: string
}

export interface WindowRows {
  searchGroups: SearchGroupRow[]
  toolCodes: ToolCodeRow[]
  runs: RunRow[]
  statuses: StatusRow[]
  firstStep: FirstStepRow
  facts: FactsRow
  claimKinds: ClaimKindRow[]
  output: OutputRow
  usage: UsageRow[]
}

/** The tool calls of a turn.output row, or none when its payload holds no list. */
const toolCallsOf = Prisma.sql`jsonb_array_elements(CASE WHEN jsonb_typeof(e.payload->'events') = 'array'
  THEN e.payload->'events' ELSE '[]'::jsonb END)`

/** Reads the rows of one window. The caller holds the read-only transaction. */
export async function readWindowRows(db: Db, window: MetricsWindow): Promise<WindowRows> {
  const { from, to, cap } = window
  const turnsStarted = Prisma.sql`SELECT tt.id FROM task_turns tt JOIN tasks t ON t.id = tt.task_id
    WHERE t.kind = 'chat' AND tt.started_at >= ${from} AND tt.started_at < ${to}`

  const searchGroups = await db.$queryRaw<SearchGroupRow[]>`
    WITH k AS (
      SELECT k.id AS key_id, k.task_id, k.session_id, k.turn_no, k.first_epoch
      FROM llm_keys k JOIN tasks t ON t.id = k.task_id
      WHERE t.kind = 'chat' AND k.issued_at >= ${from} AND k.issued_at < ${to}),
    u AS (
      SELECT u.key_id, count(*)::int AS calls, sum(u.cost_rub) AS rub,
        max(u.cache_read_tokens::bigint + u.input_uncached_tokens + u.cache_write_tokens) AS max_ctx
      FROM token_usage u JOIN k USING (key_id) GROUP BY u.key_id),
    s AS (
      SELECT w.task_id, w.session_id, w.turn_no, w.first_epoch,
        count(*) FILTER (WHERE w.status IS NULL OR w.status NOT LIKE 'refused%')::int AS searches,
        count(*) FILTER (WHERE w.status = 'refused_turn')::int AS refused_turn
      FROM web_search_calls w JOIN k USING (task_id, session_id, turn_no, first_epoch)
      GROUP BY 1, 2, 3, 4),
    g AS (
      SELECT CASE WHEN coalesce(s.searches, 0) = 0 AND coalesce(s.refused_turn, 0) = 0 THEN 'no_search'
          WHEN s.searches >= ${cap} OR s.refused_turn > 0 THEN 'at_cap' ELSE 'under_cap' END AS grp,
        u.calls, u.rub, u.max_ctx,
        coalesce(s.searches, 0) AS searches, coalesce(s.refused_turn, 0) AS refused_turn
      FROM k JOIN u USING (key_id)
      LEFT JOIN s USING (task_id, session_id, turn_no, first_epoch))
    SELECT grp, count(*)::int AS turns,
      (percentile_disc(0.5) WITHIN GROUP (ORDER BY rub))::text AS "medRub",
      (percentile_disc(0.9) WITHIN GROUP (ORDER BY rub))::text AS "p90Rub",
      sum(rub)::text AS "totalRub",
      avg(calls)::float8 AS "avgCalls",
      (percentile_disc(0.5) WITHIN GROUP (ORDER BY calls))::float8 AS "medCalls",
      (percentile_disc(0.9) WITHIN GROUP (ORDER BY calls))::float8 AS "p90Calls",
      (percentile_disc(0.5) WITHIN GROUP (ORDER BY max_ctx))::float8 AS "medCtx",
      (percentile_disc(0.9) WITHIN GROUP (ORDER BY max_ctx))::float8 AS "p90Ctx",
      sum(searches)::int AS searches, sum(refused_turn)::int AS "refusedTurn"
    FROM g GROUP BY grp ORDER BY grp`

  const toolCodes = await db.$queryRaw<ToolCodeRow[]>`
    SELECT coalesce(ev->>'tool', '') AS tool, coalesce(ev->>'code', '') AS code,
      count(*)::int AS calls, count(*) FILTER (WHERE ev->>'ok' = 'false')::int AS failed
    FROM (${turnsStarted}) tt
    JOIN task_events e ON e.turn_id = tt.id AND e.type = 'turn.output'
    CROSS JOIN LATERAL ${toolCallsOf} ev
    WHERE ev->>'type' = 'tool_call'
    GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2`

  // Ordered by the row and the place in it: the order calls ended in, enough for a run (plan 101, М3).
  const runs = await db.$queryRaw<RunRow[]>`
    WITH c AS (
      SELECT e.turn_id, e.id, o.ord,
        coalesce(o.ev->>'ok' = 'true' AND o.ev->>'code' IS NULL, false) AS good
      FROM (${turnsStarted}) tt
      JOIN task_events e ON e.turn_id = tt.id AND e.type = 'turn.output'
      CROSS JOIN LATERAL ${toolCallsOf} WITH ORDINALITY AS o(ev, ord)
      WHERE o.ev->>'type' = 'tool_call'),
    g AS (
      SELECT turn_id, good,
        row_number() OVER (PARTITION BY turn_id ORDER BY id, ord)
          - row_number() OVER (PARTITION BY turn_id, good ORDER BY id, ord) AS grp
      FROM c),
    r AS (
      SELECT turn_id, max(n) AS longest
      FROM (SELECT turn_id, grp, count(*) AS n FROM g WHERE NOT good GROUP BY 1, 2) bad
      GROUP BY 1)
    SELECT coalesce(r.longest, 0)::int AS longest, count(*)::int AS turns
    FROM (SELECT DISTINCT turn_id FROM c) d LEFT JOIN r USING (turn_id)
    GROUP BY 1 ORDER BY 1`

  const statuses = await db.$queryRaw<StatusRow[]>`
    SELECT coalesce(status, 'pending') AS status, count(*)::int AS n
    FROM web_search_calls WHERE created_at >= ${from} AND created_at < ${to}
    GROUP BY 1 ORDER BY 2 DESC, 1`

  const [firstStep] = await db.$queryRaw<FirstStepRow[]>`
    WITH tt AS (
      SELECT tt.id, tt.started_at FROM task_turns tt JOIN tasks t ON t.id = tt.task_id
      WHERE t.kind = 'chat' AND tt.started_at >= ${from} AND tt.started_at < ${to}),
    f AS (
      SELECT tt.id, extract(epoch FROM min(e.created_at) - tt.started_at)::float8 AS secs
      FROM tt JOIN task_events e ON e.turn_id = tt.id AND e.type = 'turn.output'
      WHERE e.payload->'events' @> '[{"type":"tool_call"}]'
      GROUP BY tt.id, tt.started_at),
    r AS (
      SELECT DISTINCT ON (u.turn_id) u.reasoning_tokens
      FROM token_usage u JOIN tt ON tt.id = u.turn_id
      ORDER BY u.turn_id, u.occurred_at, u.id)
    SELECT (SELECT count(*) FROM tt)::int AS turns,
      (SELECT count(*) FROM f)::int AS "withTool",
      (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY secs) FROM f) AS "medSecs",
      (SELECT percentile_cont(0.9) WITHIN GROUP (ORDER BY secs) FROM f) AS "p90Secs",
      (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY reasoning_tokens) FROM r) AS "medReasoning",
      (SELECT percentile_cont(0.9) WITHIN GROUP (ORDER BY reasoning_tokens) FROM r) AS "p90Reasoning"`

  const turnsCompleted = Prisma.sql`SELECT tt.id FROM task_turns tt JOIN tasks t ON t.id = tt.task_id
    WHERE t.kind = 'chat' AND tt.status = 'completed'
      AND tt.finished_at >= ${from} AND tt.finished_at < ${to}`
  // A row of the audit of claims carries `claims`; the line of the platform does not (plan 101, К3).
  const [facts] = await db.$queryRaw<FactsRow[]>`
    WITH done AS (${turnsCompleted}),
    f AS (
      SELECT e.turn_id, e.payload,
        coalesce(jsonb_typeof(e.payload->'claims') = 'array', false) AS is_claims
      FROM done JOIN task_events e ON e.turn_id = done.id AND e.type = 'feed.facts')
    SELECT (SELECT count(*) FROM done)::int AS completed,
      (SELECT count(*) FROM f WHERE NOT is_claims)::int AS "factsRows",
      (SELECT count(*) FROM f WHERE is_claims)::int AS "claimsRows",
      (SELECT count(*) FROM f WHERE NOT is_claims AND jsonb_typeof(payload->'layout') = 'object'
        AND ((payload->'layout'->>'checked')::int < (payload->'layout'->>'changed')::int
          OR (payload->'layout'->>'flagged')::int > 0))::int AS "layoutRows",
      (SELECT count(*) FROM f WHERE NOT is_claims AND jsonb_typeof(payload->'sources') = 'object'
        AND coalesce((payload->'sources'->>'unopened')::int, 0)
          + coalesce((payload->'sources'->>'snippet')::int, 0) > 0)::int AS "sourcesRows",
      (SELECT count(DISTINCT r.turn_id) FROM done
        JOIN task_events r ON r.turn_id = done.id AND r.type = 'feed.result'
        WHERE r.payload->>'message' ~* ${OVERCLAIM_PATTERN}
          AND EXISTS (SELECT 1 FROM f WHERE f.turn_id = r.turn_id AND NOT f.is_claims))::int
        AS "overclaimTurns"`

  const claimKinds = await db.$queryRaw<ClaimKindRow[]>`
    SELECT coalesce(c->>'kind', '') AS kind, count(*)::int AS n
    FROM (${turnsCompleted}) done
    JOIN task_events e ON e.turn_id = done.id AND e.type = 'feed.facts'
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(e.payload->'claims') = 'array'
      THEN e.payload->'claims' ELSE '[]'::jsonb END) c
    GROUP BY 1 ORDER BY 2 DESC, 1`

  const [output] = await db.$queryRaw<OutputRow[]>`
    SELECT count(*)::int AS rows, count(DISTINCT e.turn_id)::int AS turns,
      coalesce(sum(pg_column_size(e.payload)), 0)::float8 AS bytes,
      coalesce(sum(pg_column_size(e.payload)) FILTER (
        WHERE e.payload @> '{"events":[{"type":"draft"}]}'), 0)::float8 AS "draftBytes",
      count(*) FILTER (WHERE e.s3_key IS NOT NULL)::int AS offloaded
    FROM (${turnsStarted}) tt JOIN task_events e ON e.turn_id = tt.id AND e.type = 'turn.output'`

  const usage = await db.$queryRaw<UsageRow[]>`
    SELECT t.kind::text AS kind, count(*)::int AS calls,
      sum(u.cache_read_tokens)::float8 AS "cacheRead",
      sum(u.input_uncached_tokens)::float8 AS "inputUncached",
      sum(u.cache_write_tokens)::float8 AS "cacheWrite",
      sum(u.output_tokens)::float8 AS output,
      sum(u.cost_rub)::text AS rub
    FROM token_usage u JOIN tasks t ON t.id = u.task_id
    WHERE u.occurred_at >= ${from} AND u.occurred_at < ${to}
    GROUP BY 1 ORDER BY 1`

  return {
    searchGroups,
    toolCodes,
    runs,
    statuses,
    firstStep: firstStep!,
    facts: facts!,
    claimKinds,
    output: output!,
    usage,
  }
}

// ── The metrics made of the rows ─────────────────────────────────────────────────────────────

const SEARCH_GROUPS = ['no_search', 'under_cap', 'at_cap'] as const

export interface ToolMetrics {
  tool: string
  calls: number
  failed: number
  bad: number
  badShare: number
  codes: Record<string, number>
}

export interface WindowMetrics {
  window: { from: string; to: string; days: number; searchCap: number }
  m1: {
    turns: number
    groups: Record<
      (typeof SEARCH_GROUPS)[number],
      {
        turns: number
        share: number | null
        medRub: string | null
        p90Rub: string | null
        totalRub: string
        avgCalls: number | null
        medCalls: number | null
        p90Calls: number | null
        medMaxContext: number | null
        p90MaxContext: number | null
      }
    >
  }
  m2: { calls: number; badShare: number | null; readPageShare: number | null; tools: ToolMetrics[] }
  m3: {
    turns: number
    deadEndShare: number | null
    histogram: Record<'0' | '1' | '2' | '3-4' | '5-9' | '10+', number>
  }
  m4: {
    statuses: Record<string, number>
    refusedTurnPerTurn: number | null
    refusedTurnPerSearchTurn: number | null
  }
  m5: {
    turns: number
    withTool: number
    medSecondsToFirstTool: number | null
    p90SecondsToFirstTool: number | null
    medFirstReasoningTokens: number | null
    p90FirstReasoningTokens: number | null
  }
  m6: {
    completedTurns: number
    factsRowsPer100: number | null
    claimsRowsPer100: number | null
    layoutRowsPer100: number | null
    sourcesRowsPer100: number | null
    overclaimTurnsPer100: number | null
    counts: { facts: number; claims: number; layout: number; sources: number; overclaim: number }
    claimKinds: Record<string, number>
  }
  m7: {
    rows: number
    bytes: number
    bytesPerTurn: number | null
    bytesPerDay: number
    draftShare: number | null
    offloadedRows: number
  }
  m9: {
    cacheReadShare: number | null
    chatRub: string
    claimsAuditRub: string
    claimsAuditRubPerDay: string
    byKind: Record<string, { calls: number; cacheReadShare: number | null; rub: string }>
  }
}

const ratio = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null)
const per100 = (part: number, whole: number): number | null =>
  whole > 0 ? (part * 100) / whole : null
const rub = (text: string | null | undefined): Prisma.Decimal => new Prisma.Decimal(text ?? 0)
const money = (value: Prisma.Decimal): string => value.toFixed(2)
const moneyOrNull = (text: string | null): string | null =>
  text === null ? null : money(rub(text))
const cacheShare = (row: Pick<UsageRow, 'cacheRead' | 'inputUncached' | 'cacheWrite'>) =>
  ratio(row.cacheRead, row.cacheRead + row.inputUncached + row.cacheWrite)

/** Pure: the metrics of one window from its rows. */
export function windowMetrics(window: MetricsWindow, rows: WindowRows): WindowMetrics {
  const m1Turns = rows.searchGroups.reduce((sum, row) => sum + row.turns, 0)
  const groups = Object.fromEntries(
    SEARCH_GROUPS.map((grp) => {
      const row = rows.searchGroups.find((each) => each.grp === grp)
      return [
        grp,
        {
          turns: row?.turns ?? 0,
          share: ratio(row?.turns ?? 0, m1Turns),
          medRub: moneyOrNull(row?.medRub ?? null),
          p90Rub: moneyOrNull(row?.p90Rub ?? null),
          totalRub: money(rub(row?.totalRub)),
          avgCalls: row?.avgCalls ?? null,
          medCalls: row?.medCalls ?? null,
          p90Calls: row?.p90Calls ?? null,
          medMaxContext: row?.medCtx ?? null,
          p90MaxContext: row?.p90Ctx ?? null,
        },
      ]
    }),
  ) as WindowMetrics['m1']['groups']

  const byTool = new Map<string, ToolMetrics>()
  for (const row of rows.toolCodes) {
    const tool = byTool.get(row.tool) ?? {
      tool: row.tool,
      calls: 0,
      failed: 0,
      bad: 0,
      badShare: 0,
      codes: {},
    }
    tool.calls += row.calls
    tool.failed += row.failed
    // A call with a code is bad even when ok: a platform refusal comes as ok with its code (С1).
    tool.bad += row.code === '' ? row.failed : row.calls
    if (row.code !== '') tool.codes[row.code] = (tool.codes[row.code] ?? 0) + row.calls
    byTool.set(row.tool, tool)
  }
  const tools = [...byTool.values()]
    .map((tool) => ({ ...tool, badShare: tool.calls > 0 ? tool.bad / tool.calls : 0 }))
    .sort((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool))
  const calls = tools.reduce((sum, tool) => sum + tool.calls, 0)
  const bad = tools.reduce((sum, tool) => sum + tool.bad, 0)
  const callsOf = (name: string) => byTool.get(name)?.calls ?? 0
  const pageReads = PAGE_READERS.reduce((sum, name) => sum + callsOf(name), 0)

  const histogram: WindowMetrics['m3']['histogram'] = {
    '0': 0,
    '1': 0,
    '2': 0,
    '3-4': 0,
    '5-9': 0,
    '10+': 0,
  }
  for (const row of rows.runs) {
    const bucket =
      row.longest >= 10
        ? '10+'
        : row.longest >= 5
          ? '5-9'
          : row.longest >= 3
            ? '3-4'
            : (String(row.longest) as '0' | '1' | '2')
    histogram[bucket] += row.turns
  }
  const runTurns = rows.runs.reduce((sum, row) => sum + row.turns, 0)
  const deadEnds = rows.runs
    .filter((row) => row.longest >= DEAD_END_RUN)
    .reduce((sum, row) => sum + row.turns, 0)

  const refusedTurn = rows.searchGroups.reduce((sum, row) => sum + row.refusedTurn, 0)
  const searchTurns = rows.searchGroups
    .filter((row) => row.grp !== 'no_search')
    .reduce((sum, row) => sum + row.turns, 0)

  const { facts } = rows
  const usageOf = (kind: string) => rows.usage.find((row) => row.kind === kind)
  const chat = usageOf('chat')
  const audit = usageOf('claims_audit')
  const auditRub = rub(audit?.rub)

  return {
    window: {
      from: window.from.toISOString(),
      to: window.to.toISOString(),
      days: Number(window.days.toFixed(3)),
      searchCap: window.cap,
    },
    m1: { turns: m1Turns, groups },
    m2: {
      calls,
      badShare: ratio(bad, calls),
      readPageShare: ratio(callsOf('read_page'), pageReads),
      tools,
    },
    m3: { turns: runTurns, deadEndShare: ratio(deadEnds, runTurns), histogram },
    m4: {
      statuses: Object.fromEntries(rows.statuses.map((row) => [row.status, row.n])),
      refusedTurnPerTurn: ratio(refusedTurn, m1Turns),
      refusedTurnPerSearchTurn: ratio(refusedTurn, searchTurns),
    },
    m5: {
      turns: rows.firstStep.turns,
      withTool: rows.firstStep.withTool,
      medSecondsToFirstTool: rows.firstStep.medSecs,
      p90SecondsToFirstTool: rows.firstStep.p90Secs,
      medFirstReasoningTokens: rows.firstStep.medReasoning,
      p90FirstReasoningTokens: rows.firstStep.p90Reasoning,
    },
    m6: {
      completedTurns: facts.completed,
      factsRowsPer100: per100(facts.factsRows, facts.completed),
      claimsRowsPer100: per100(facts.claimsRows, facts.completed),
      layoutRowsPer100: per100(facts.layoutRows, facts.completed),
      sourcesRowsPer100: per100(facts.sourcesRows, facts.completed),
      overclaimTurnsPer100: per100(facts.overclaimTurns, facts.completed),
      counts: {
        facts: facts.factsRows,
        claims: facts.claimsRows,
        layout: facts.layoutRows,
        sources: facts.sourcesRows,
        overclaim: facts.overclaimTurns,
      },
      claimKinds: Object.fromEntries(rows.claimKinds.map((row) => [row.kind, row.n])),
    },
    m7: {
      rows: rows.output.rows,
      bytes: rows.output.bytes,
      bytesPerTurn: ratio(rows.output.bytes, rows.output.turns),
      bytesPerDay: window.days > 0 ? rows.output.bytes / window.days : 0,
      draftShare: ratio(rows.output.draftBytes, rows.output.bytes),
      offloadedRows: rows.output.offloaded,
    },
    m9: {
      cacheReadShare: chat ? cacheShare(chat) : null,
      chatRub: money(rub(chat?.rub)),
      claimsAuditRub: money(auditRub),
      claimsAuditRubPerDay: money(window.days > 0 ? auditRub.div(window.days) : auditRub),
      byKind: Object.fromEntries(
        rows.usage.map((row) => [
          row.kind,
          { calls: row.calls, cacheReadShare: cacheShare(row), rub: money(rub(row.rub)) },
        ]),
      ),
    },
  }
}

// ── The table ────────────────────────────────────────────────────────────────────────────────

type Format = 'int' | 'num' | 'share' | 'rub' | 'secs' | 'bytes'

export interface MetricLine {
  key: string
  label: string
  format: Format
  before: number | string | null
  after: number | string | null
  /** after − before; a string for rubles (Decimal), null when either side is missing. */
  delta: number | string | null
  /** The change relative to before, in percent; null when before is 0 or missing. */
  deltaPct: number | null
}

type Pick1 = (metrics: WindowMetrics) => number | string | null

/** The lines of the table: the main number of each metric, in the order of plan 101 §5. */
function lineSpecs(before: WindowMetrics, after: WindowMetrics): [string, string, Format, Pick1][] {
  const specs: [string, string, Format, Pick1][] = []
  const add = (key: string, label: string, format: Format, pick: Pick1) =>
    specs.push([key, label, format, pick])
  add('m1.turns', 'М1 ходов (ключей)', 'int', (m) => m.m1.turns)
  for (const grp of SEARCH_GROUPS) {
    add(`m1.${grp}.share`, `М1 ${grp}: доля ходов`, 'share', (m) => m.m1.groups[grp].share)
    add(`m1.${grp}.medRub`, `М1 ${grp}: медиана ₽`, 'rub', (m) => m.m1.groups[grp].medRub)
    add(`m1.${grp}.p90Rub`, `М1 ${grp}: p90 ₽`, 'rub', (m) => m.m1.groups[grp].p90Rub)
    add(`m1.${grp}.avgCalls`, `М1 ${grp}: шагов в среднем`, 'num', (m) => m.m1.groups[grp].avgCalls)
    add(
      `m1.${grp}.medMaxContext`,
      `М1 ${grp}: медиана макс. контекста`,
      'int',
      (m) => m.m1.groups[grp].medMaxContext,
    )
  }
  add('m2.calls', 'М2 вызовов инструментов', 'int', (m) => m.m2.calls)
  add('m2.badShare', 'М2 доля плохих вызовов', 'share', (m) => m.m2.badShare)
  add('m2.readPageShare', 'М2 доля read_page в чтениях', 'share', (m) => m.m2.readPageShare)
  // The tools of either window, the most called first, at most ten.
  const tools = [...new Set([...after.m2.tools, ...before.m2.tools].map((tool) => tool.tool))]
  const calls = (tool: string) =>
    (after.m2.tools.find((t) => t.tool === tool)?.calls ?? 0) +
    (before.m2.tools.find((t) => t.tool === tool)?.calls ?? 0)
  for (const tool of tools.sort((a, b) => calls(b) - calls(a)).slice(0, 10))
    add(
      `m2.tool.${tool}.badShare`,
      `М2 ${tool}: доля плохих`,
      'share',
      (m) => m.m2.tools.find((t) => t.tool === tool)?.badShare ?? null,
    )
  add('m3.turns', 'М3 ходов с вызовами', 'int', (m) => m.m3.turns)
  add(
    'm3.deadEndShare',
    `М3 доля ходов с серией ≥ ${DEAD_END_RUN}`,
    'share',
    (m) => m.m3.deadEndShare,
  )
  const statuses = [
    ...new Set([...Object.keys(after.m4.statuses), ...Object.keys(before.m4.statuses)]),
  ].sort()
  for (const status of statuses)
    add(`m4.status.${status}`, `М4 поиск ${status}`, 'int', (m) => m.m4.statuses[status] ?? 0)
  add('m4.refusedTurnPerTurn', 'М4 refused_turn на ход', 'num', (m) => m.m4.refusedTurnPerTurn)
  add('m5.medSecs', 'М5 до первого вызова, медиана', 'secs', (m) => m.m5.medSecondsToFirstTool)
  add('m5.p90Secs', 'М5 до первого вызова, p90', 'secs', (m) => m.m5.p90SecondsToFirstTool)
  add(
    'm5.medReasoning',
    'М5 рассуждения 1-го шага, медиана',
    'int',
    (m) => m.m5.medFirstReasoningTokens,
  )
  add(
    'm5.p90Reasoning',
    'М5 рассуждения 1-го шага, p90',
    'int',
    (m) => m.m5.p90FirstReasoningTokens,
  )
  add('m6.completed', 'М6 законченных ходов', 'int', (m) => m.m6.completedTurns)
  add('m6.factsPer100', 'М6 feed.facts на 100 ходов', 'num', (m) => m.m6.factsRowsPer100)
  add('m6.claimsPer100', 'М6 claims на 100 ходов', 'num', (m) => m.m6.claimsRowsPer100)
  add(
    'm6.overclaimPer100',
    'М6 «проверил все» при facts, на 100',
    'num',
    (m) => m.m6.overclaimTurnsPer100,
  )
  add('m7.bytesPerTurn', 'М7 turn.output на ход', 'bytes', (m) => m.m7.bytesPerTurn)
  add('m7.bytesPerDay', 'М7 turn.output за день', 'bytes', (m) => m.m7.bytesPerDay)
  add('m7.draftShare', 'М7 доля черновиков', 'share', (m) => m.m7.draftShare)
  add('m9.cacheReadShare', 'М9 доля чтения кэша (чаты)', 'share', (m) => m.m9.cacheReadShare)
  add('m9.auditRubPerDay', 'М9 аудит утверждений, ₽/день', 'rub', (m) => m.m9.claimsAuditRubPerDay)
  return specs
}

/** Pure: the lines of the table with their changes. */
export function metricLines(before: WindowMetrics, after: WindowMetrics): MetricLine[] {
  return lineSpecs(before, after).map(([key, label, format, pick]) => {
    const b = pick(before)
    const a = pick(after)
    let delta: number | string | null = null
    let deltaPct: number | null = null
    if (a !== null && b !== null) {
      if (format === 'rub') {
        const d = rub(String(a)).minus(rub(String(b)))
        delta = money(d)
        if (!rub(String(b)).isZero())
          deltaPct = d
            .div(rub(String(b)))
            .times(100)
            .toNumber()
      } else {
        delta = Number(a) - Number(b)
        if (Number(b) !== 0) deltaPct = (delta / Number(b)) * 100
      }
    }
    return { key, label, format, before: b, after: a, delta, deltaPct }
  })
}

function shown(value: number | string | null, format: Format, signed = false): string {
  if (value === null) return '—'
  if (format === 'rub') {
    const text = String(value)
    return signed && !text.startsWith('-') && !/^0(\.0+)?$/u.test(text) ? `+${text}` : text
  }
  const n = Number(value)
  const sign = signed && n > 0 ? '+' : ''
  switch (format) {
    case 'int':
      return `${sign}${Math.round(n)}`
    case 'num':
      return `${sign}${n.toFixed(2)}`
    case 'share':
      // A change of a share is in points.
      return signed ? `${sign}${(n * 100).toFixed(1)} п.п.` : `${(n * 100).toFixed(1)}%`
    case 'secs':
      return `${sign}${n.toFixed(1)} с`
    case 'bytes': {
      const abs = Math.abs(n)
      const [unit, div] =
        abs >= 1024 ** 3
          ? ['ГиБ', 1024 ** 3]
          : abs >= 1024 ** 2
            ? ['МиБ', 1024 ** 2]
            : abs >= 1024
              ? ['КиБ', 1024]
              : ['Б', 1]
      return `${sign}${(n / div).toFixed(div === 1 ? 0 : 1)} ${unit}`
    }
  }
}

/** Pure: the compact table the operator reads. */
export function metricsTable(report: HarnessMetricsReport): string[] {
  const { before, after } = report.windows
  const head = ['Метрика', 'до', 'после', 'Δ', 'Δ%']
  const body = report.lines.map((line) => [
    line.label,
    shown(line.before, line.format),
    shown(line.after, line.format),
    shown(line.delta, line.format, true),
    line.deltaPct === null ? '—' : `${line.deltaPct > 0 ? '+' : ''}${line.deltaPct.toFixed(0)}%`,
  ])
  const widths = head.map((_, col) =>
    Math.max(...[head, ...body].map((row) => [...row[col]!].length)),
  )
  const row = (cells: string[]) =>
    cells
      .map((cell, col) => (col === 0 ? cell.padEnd(widths[col]!) : cell.padStart(widths[col]!)))
      .join('  ')
      .trimEnd()
  const window = (w: WindowMetrics['window']) =>
    `${w.from.slice(0, 16)}Z — ${w.to.slice(0, 16)}Z (${w.days} дн., лимит поиска ${w.searchCap})`
  return [
    `до:    ${window(before)}`,
    `после: ${window(after)}`,
    '',
    row(head),
    row(widths.map((width) => '─'.repeat(width))),
    ...body.map(row),
    '',
    'М8 в БД не видна: стенд verify:artifacts. Все числа — в --json.',
  ]
}

export interface HarnessMetricsReport {
  generatedAt: string
  windows: { before: WindowMetrics['window']; after: WindowMetrics['window'] }
  before: WindowMetrics
  after: WindowMetrics
  lines: MetricLine[]
}

export function harnessMetricsReport(
  before: WindowMetrics,
  after: WindowMetrics,
  now: Date,
): HarnessMetricsReport {
  return {
    generatedAt: now.toISOString(),
    windows: { before: before.window, after: after.window },
    before,
    after,
    lines: metricLines(before, after),
  }
}

/**
 * Both windows in one transaction that cannot write: REPEATABLE READ, so the two windows see one
 * snapshot, READ ONLY, and a statement timeout of its own (SET LOCAL ends with it).
 */
export async function readBothWindows(
  prisma: PrismaClient,
  windows: { before: MetricsWindow; after: MetricsWindow },
  timeoutSec: number,
): Promise<{ before: WindowRows; after: WindowRows }> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${timeoutSec * 1000}`)
      const [mode] = await tx.$queryRaw<
        { ro: string }[]
      >`SELECT current_setting('transaction_read_only') AS ro`
      if (mode?.ro !== 'on') throw new Error('Транзакция не только для чтения: прерываю.')
      const before = await readWindowRows(tx, windows.before)
      const after = await readWindowRows(tx, windows.after)
      return { before, after }
    },
    // Eighteen statements; the whole is bounded by them.
    { maxWait: 10_000, timeout: timeoutSec * 1000 * 18 },
  )
}

export async function runHarnessMetrics(
  args: readonly string[],
  env: Env = process.env,
  write: Write = (text) => void process.stdout.write(text),
  now: () => Date = () => new Date(),
): Promise<void> {
  const parsed = harnessMetricsArgs(args)
  if (!parsed) return write(HARNESS_METRICS_HELP)
  if (!appEnvSchema.safeParse(env.APP_ENV).success)
    throw new Error('Задайте APP_ENV: development, test или production.')
  const windows = metricsWindows(parsed, now())
  const prisma = createPrismaClient({ ...dbConfigFromEnv(env), log: [] })
  try {
    const rows = await readBothWindows(prisma, windows, parsed.timeout)
    const report = harnessMetricsReport(
      windowMetrics(windows.before, rows.before),
      windowMetrics(windows.after, rows.after),
      now(),
    )
    const json = `${JSON.stringify(report, null, 2)}\n`
    if (parsed.json === '-') return write(json)
    for (const line of metricsTable(report)) write(`${line}\n`)
    if (parsed.json !== undefined) {
      await writeFile(parsed.json, json)
      write(`JSON: ${parsed.json}\n`)
    }
  } finally {
    await prisma.$disconnect().catch(() => undefined)
  }
}
