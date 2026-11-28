import { insertFeedEvent, Prisma, type PrismaClient } from '@repo/db'
import {
  feedFactsPayloadSchema,
  feedFactsShown,
  isDomainError,
  type FeedFactsPayload,
  type FeedFactsUnit,
} from '@repo/domain'

// The facts of the platform below the answer of a completed turn (docs/plan/101-harness-
// reliability.md, С2, ОН13): honesty held by the trusted side, not by the model's words. Core
// compares the frames the turn changed (artifact_ops) with those `artifact_layout` drew after
// their last change (artifact_layout_checks, written by mcp, С7), and the links of the answer and
// of the blocks the turn wrote with the hosts the agent opened (tool_call.host of the shell's own
// page fetching, С1, and the addresses of commands that ended well). One row `feed.facts`, only
// when something is unchecked. Read by the common events alone: no tool name of a shell here.
//
// What the platform cannot know it does not claim: the cloud browser stores no address (spec §8),
// so a turn that opened pages there says nothing of its links; a turn that searched the web with
// the platform's search names its unopened links «known from the results» — the results are not
// stored either (ВП4), so it is the turn, not the link, that searched. An address the client gave
// in a request of the chat is the client's own source: it is never told as unopened (plan 102, И3).

/** The platform's tools whose pages are seen in the cloud browser: their addresses are never kept. */
const BROWSER_TOOLS: ReadonlySet<string> = new Set(['web_open', 'web_observe'])
/** The platform's web search: its results come as snippets. */
const SEARCH_TOOLS: ReadonlySet<string> = new Set(['search_web'])

/** Bounds of what one turn reads: a long chat stays one query each. */
const FRAMES_MAX = 2000
const BLOCKS_MAX = 500
const OPENED_MAX = 5000
const COUNT_MAX = 1000

/** A top-level frame the turn changed, and its last layout check in the turn. */
export interface ChangedFrame {
  /** The kind of its artifact (`slides`, `canvas`, `image`). */
  kind: string
  changedAt: Date
  checkedAt: Date | null
  problems: number | null
}

export interface SourceEvidence {
  /** Links of the answer and of the blocks of the turn: distinct addresses, see `sourceUrlsOf`. */
  urls: readonly string[]
  /**
   * Addresses the client gave in the requests of this chat (`sourceUrlsOf` form): the client's
   * own, never counted as unopened (plan 102, И3).
   */
  given?: ReadonlySet<string>
  /** Hosts the agent opened in this chat (`hostOf` form). */
  opened: ReadonlySet<string>
  /** The turn used the platform's web search with a result. */
  searched: boolean
  /** The turn opened a page in the cloud browser: its links are not told. */
  browsed: boolean
}

const unitOf = (kinds: ReadonlySet<string>): FeedFactsUnit => {
  if (kinds.size !== 1) return 'frame'
  const [kind] = [...kinds]
  return kind === 'slides'
    ? 'slide'
    : kind === 'canvas'
      ? 'screen'
      : kind === 'image'
        ? 'picture'
        : 'frame'
}

/** A host as the comparison reads it: lower case, without `www.` and the final dot; null — none. */
export function hostOf(address: string): string | null {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const host = url.hostname
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^www\./, '')
  return host === '' ? null : host
}

const LINK = /\bhttps?:\/\/[^\s<>"'`()[\]{}]+/giu
// What a page loads is no source: pictures, styles, fonts and media of an HTML block, the
// pictures of Markdown.
const ASSETS = [
  /<link\b[^>]*>/giu,
  /\b(?:src|srcset|poster|data-src)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/giu,
  /url\(\s*[^)]*\)/giu,
  /!\[[^\]]*\]\([^)]*\)/gu,
]

/**
 * The links the texts name as sources: http(s) addresses, without their fragment and the
 * punctuation that ends a sentence, distinct; pictures and styles a block loads and the platform's
 * own hosts (`own` and their subdomains — a published page of the client) are left out.
 */
export function sourceUrlsOf(texts: readonly string[], own: readonly string[] = []): string[] {
  const urls = new Set<string>()
  for (const text of texts) {
    let rest = text
    for (const asset of ASSETS) rest = rest.replace(asset, ' ')
    for (const match of rest.matchAll(LINK)) {
      const raw = match[0].replace(/[.,;:!?»…*_~]+$/u, '')
      const host = hostOf(raw)
      if (host === null) continue
      if (own.some((mine) => host === mine || host.endsWith(`.${mine}`))) continue
      const url = new URL(raw)
      url.hash = ''
      urls.add(url.toString())
    }
  }
  return [...urls]
}

/**
 * The comparison (С2), pure: the frames changed and checked since, the links whose host the agent
 * did not open. Null — nothing unchecked, no row.
 */
export function turnFactsOf(input: {
  frames: readonly ChangedFrame[]
  sources: SourceEvidence | null
}): FeedFactsPayload | null {
  let layout: FeedFactsPayload['layout'] = null
  if (input.frames.length > 0) {
    const changed = input.frames.slice(0, COUNT_MAX)
    const checked = changed.filter(
      (frame) => frame.checkedAt !== null && frame.checkedAt.getTime() >= frame.changedAt.getTime(),
    )
    layout = {
      unit: unitOf(new Set(changed.map((frame) => frame.kind))),
      changed: changed.length,
      checked: checked.length,
      flagged: checked.filter((frame) => (frame.problems ?? 0) > 0).length,
    }
  }
  let sources: FeedFactsPayload['sources'] = null
  const evidence = input.sources
  if (evidence !== null && !evidence.browsed) {
    const unopened = Math.min(
      evidence.urls.filter((url) => {
        if (evidence.given?.has(url) === true) return false
        const host = hostOf(url)
        return host !== null && !evidence.opened.has(host)
      }).length,
      COUNT_MAX,
    )
    sources = evidence.searched ? { unopened: 0, snippet: unopened } : { unopened, snippet: 0 }
  }
  const facts = { layout, sources }
  if (!feedFactsShown(facts)) return null
  return feedFactsPayloadSchema.parse({ v: 1, ...facts })
}

export interface TurnFactsDependencies {
  db: Pick<PrismaClient, '$queryRaw' | 'taskTurn' | 'taskEvent'>
  /** The platform's own hosts (the cabinet, the published pages under it): never a source. */
  ownHosts?: readonly string[]
  logger?: { warn(message: string): void }
}

type CallRow = { tool: unknown; ok: unknown; code: unknown; turn: unknown }

export class TurnFacts {
  readonly #deps: TurnFactsDependencies

  constructor(deps: TurnFactsDependencies) {
    this.#deps = deps
  }

  /**
   * After the answer of a completed turn: the row `feed.facts`, at most one a turn, when
   * something is unchecked. Never throws; nothing of the turn's texts is logged.
   */
  async tell(taskId: string, turn: number): Promise<void> {
    const { db } = this.#deps
    try {
      const turnRow = await db.taskTurn.findFirst({
        where: { taskId, turnNo: turn },
        select: { id: true },
      })
      if (turnRow === null) return
      // A row of the audit of claims (plan 101, К3) carries `claims` and is not this line.
      const rows = await db.taskEvent.findMany({
        where: { taskId, turnId: turnRow.id, type: 'feed.facts' },
        select: { payload: true },
        take: 5,
      })
      if (rows.some((row) => !isClaimsRow(row.payload))) return
      const [frames, sources] = await Promise.all([
        this.#frames(taskId, turn),
        this.#sources(taskId, turn, turnRow.id),
      ])
      const payload = turnFactsOf({ frames, sources })
      if (payload === null) return
      await insertFeedEvent(db, {
        taskId,
        turnId: turnRow.id,
        // The turn it tells of: the feed shows the row in it (plan 102, И4).
        row: { type: 'feed.facts', payload: { ...payload, turn } },
      })
    } catch (error) {
      this.#deps.logger?.warn(
        `turn_facts_failed task=${taskId} turn=${turn} reason=${isDomainError(error) ? error.code : error instanceof Error ? error.name : 'unknown'}`,
      )
    }
  }

  /**
   * The top-level frames whose blocks the turn changed (a block in a frame changes its frame, a
   * block removed from a frame too), still there, with the last change and the turn's check of
   * each. The time of a change is the time of the agent's write, not of the check of its text at
   * the end of the turn (the `check` line of `settleArtifactWrites` comes after every
   * `artifact_layout` of the turn); a write the check refused changed nothing, and a frame only
   * moved among the others looks as it did.
   */
  async #frames(taskId: string, turn: number): Promise<ChangedFrame[]> {
    const rows = await this.#deps.db.$queryRaw<
      {
        kind: string
        changed_at: Date
        checked_at: Date | null
        problems: number | null
      }[]
    >`
      WITH RECURSIVE changed AS (
        SELECT w.artifact_id, w.block_key, max(w.created_at) AS at FROM artifact_ops w
        WHERE w.task_id = ${taskId}::uuid AND w.turn_no = ${turn} AND w.actor <> 'user'
          AND w.block_key IS NOT NULL AND w.kind NOT IN ('check', 'title', 'create')
          AND (w.result = 'applied' OR (w.result = 'checking' AND EXISTS (
            SELECT 1 FROM artifact_ops c
            WHERE c.artifact_id = w.artifact_id AND c.block_key = w.block_key
              AND c.task_id = w.task_id AND c.turn_no = w.turn_no
              AND c.kind = 'check' AND c.result = 'checked')))
          AND NOT (w.kind = 'move' AND EXISTS (
            SELECT 1 FROM chat_document_sections t
            WHERE t.document_id = w.artifact_id AND t.section_key = w.block_key
              AND t.parent_key IS NULL))
        GROUP BY w.artifact_id, w.block_key
      ), up AS (
        SELECT s.document_id, s.section_key, s.parent_key, s.block_kind, c.at, 0 AS depth
        FROM changed c JOIN chat_document_sections s
          ON s.document_id = c.artifact_id AND s.section_key = c.block_key
          AND (s.deleted_rev IS NULL OR s.parent_key IS NOT NULL)
        UNION ALL
        SELECT p.document_id, p.section_key, p.parent_key, p.block_kind, up.at, up.depth + 1
        FROM up JOIN chat_document_sections p
          ON p.document_id = up.document_id AND p.section_key = up.parent_key
          AND p.deleted_rev IS NULL
        WHERE up.depth < 16
      ), frames AS (
        SELECT document_id, section_key AS frame, max(at) AS changed_at FROM up
        WHERE parent_key IS NULL AND block_kind = 'frame'
        GROUP BY document_id, section_key
      )
      SELECT d.kind, f.changed_at, k.checked_at, k.problems
      FROM frames f
      JOIN chat_documents d ON d.id = f.document_id AND d.deleted_at IS NULL
      LEFT JOIN artifact_layout_checks k ON k.task_id = ${taskId}::uuid AND k.turn_no = ${turn}
        AND k.artifact_id = f.document_id AND k.frame = f.frame
      ORDER BY f.document_id, f.frame
      LIMIT ${FRAMES_MAX}`
    return rows.map((row) => ({
      kind: row.kind,
      changedAt: row.changed_at,
      checkedAt: row.checked_at,
      problems: row.problems,
    }))
  }

  async #sources(taskId: string, turn: number, turnId: string): Promise<SourceEvidence | null> {
    const { db } = this.#deps
    const [messages, blocks, calls, opened, commands, requests] = await Promise.all([
      db.$queryRaw<{ message: string | null }[]>`
        SELECT payload->>'message' AS message FROM task_events
        WHERE task_id = ${taskId}::uuid AND type = 'feed.result'
          AND payload->>'turn' = ${String(turn)}
        ORDER BY id DESC LIMIT 1`,
      // The blocks whose checked text this turn of the agent wrote (set when the check passed it).
      db.$queryRaw<{ text: string | null }[]>`
        SELECT COALESCE(s.content, s.markdown) AS text FROM chat_document_sections s
        WHERE s.deleted_rev IS NULL AND s.written_task_id = ${taskId}::uuid
          AND s.written_turn = ${turn} AND s.written_by_user_id IS NULL
        LIMIT ${BLOCKS_MAX}`,
      // Only the tool, whether it went well and its code: no host, no text. The platform's
      // tools of search and of the cloud browser, in any turn of the chat (`turn` — this one): a
      // page the cloud browser opened in an earlier turn may be the source of this answer.
      db.$queryRaw<CallRow[]>`
        SELECT o.ev->>'tool' AS tool, o.ev->'ok' AS ok, o.ev->>'code' AS code,
          (e.turn_id = ${turnId}::uuid) AS turn
        FROM task_events e
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(e.payload->'events') = 'array' THEN e.payload->'events'
          ELSE '[]'::jsonb END) AS o(ev)
        WHERE e.task_id = ${taskId}::uuid AND e.type = 'turn.output'
          AND o.ev->>'type' = 'tool_call' AND o.ev->>'tool' IN (${Prisma.join([...SEARCH_TOOLS, ...BROWSER_TOOLS])})
          AND o.ev->'ok' = 'true'::jsonb AND NOT (o.ev ? 'code')
        LIMIT ${OPENED_MAX}`,
      // The hosts of the chat's pages the shell fetched with a result (С1), in any of its turns.
      db.$queryRaw<{ host: string | null }[]>`
        SELECT DISTINCT o.ev->>'host' AS host
        FROM task_events e
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(e.payload->'events') = 'array' THEN e.payload->'events'
          ELSE '[]'::jsonb END) AS o(ev)
        WHERE e.task_id = ${taskId}::uuid AND e.type = 'turn.output'
          AND o.ev->>'type' = 'tool_call' AND o.ev ? 'host'
          AND o.ev->'ok' = 'true'::jsonb AND NOT (o.ev ? 'code')
        LIMIT ${OPENED_MAX}`,
      // Commands that ended well and named an address (a download with curl and the like).
      db.$queryRaw<{ command: string | null }[]>`
        SELECT o.ev->>'command' AS command
        FROM task_events e
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(e.payload->'events') = 'array' THEN e.payload->'events'
          ELSE '[]'::jsonb END) AS o(ev)
        WHERE e.task_id = ${taskId}::uuid AND e.type = 'turn.output'
          AND o.ev->>'type' = 'command' AND o.ev->'exitCode' = '0'::jsonb
          AND o.ev->>'command' ~* 'https?://'
        LIMIT ${OPENED_MAX}`,
      // The words of the client's requests in this chat that name an address (И3). The first
      // request of a run of a scheduled task is its instruction, which an agent may have written
      // (`raditi_schedule_create`): not the client's words.
      db.$queryRaw<{ text: string | null }[]>`
        SELECT e.payload->>'text' AS text FROM task_events e
        WHERE e.task_id = ${taskId}::uuid AND e.type = 'feed.request'
          AND e.payload->>'text' ~* 'https?://'
          AND NOT (EXISTS (SELECT 1 FROM scheduled_runs r WHERE r.task_id = e.task_id)
            AND e.id = (SELECT min(f.id) FROM task_events f
              WHERE f.task_id = e.task_id AND f.type = 'feed.request'))
        ORDER BY e.id DESC
        LIMIT ${BLOCKS_MAX}`,
    ])
    const own = this.#deps.ownHosts ?? []
    const texts = [
      ...messages.map((row) => row.message ?? ''),
      ...blocks.map((row) => row.text ?? ''),
    ]
    const urls = sourceUrlsOf(texts, own)
    if (urls.length === 0) return null
    const good = (call: CallRow) => call.ok === true && call.code === null
    const named = (tools: ReadonlySet<string>, thisTurn: boolean) =>
      calls.some(
        (call) =>
          typeof call.tool === 'string' &&
          tools.has(call.tool) &&
          good(call) &&
          (!thisTurn || call.turn === true),
      )
    const hosts = new Set<string>()
    for (const row of opened) {
      const host = row.host === null ? null : hostOf(`https://${row.host}/`)
      if (host !== null) hosts.add(host)
    }
    for (const url of sourceUrlsOf(
      commands.map((row) => row.command ?? ''),
      [],
    )) {
      const host = hostOf(url)
      if (host !== null) hosts.add(host)
    }
    return {
      urls,
      given: new Set(
        sourceUrlsOf(
          requests.map((row) => row.text ?? ''),
          own,
        ),
      ),
      opened: hosts,
      searched: named(SEARCH_TOOLS, true),
      browsed: named(BROWSER_TOOLS, false),
    }
  }
}

/** A `feed.facts` row written by the audit of claims (plan 101, К3): it has the field `claims`. */
function isClaimsRow(payload: unknown): boolean {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    !Array.isArray(payload) &&
    (payload as { claims?: unknown }).claims != null
  )
}
