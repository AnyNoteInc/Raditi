import { createHash } from 'node:crypto'

import { insertFeedEvent, Prisma, type PrismaClient } from '@repo/db'
import {
  feedFactsPayloadSchema,
  feedFactsShown,
  isDomainError,
  webSearchResultKey,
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
// so a turn that opened pages there says nothing of its links. A link the platform's search of this
// turn found is told «known from the results», any other unopened link as unopened: mcp keeps the
// sha256 of each result address (`web_search_calls.result_url_hashes`, ВП4 as changed by default in
// plan 102, finding B — never the phrase or the excerpts), and core hashes the links the same way
// (`webSearchResultKey`). An address the client gave in a request of the chat is the client's own
// source: it is never told as unopened (plan 102, И3). A contact — a phone, a mail, a dialog of a
// messenger — is no source at all, and a frame the turn's last edit brought back to what its check
// drew is checked (plan 103, Н4).

/** The platform's tools whose pages are seen in the cloud browser: their addresses are never kept. */
const BROWSER_TOOLS: ReadonlySet<string> = new Set(['web_open', 'web_observe'])

/** Bounds of what one turn reads: a long chat stays one query each. */
const FRAMES_MAX = 2000
const BLOCKS_MAX = 500
const OPENED_MAX = 5000
const FOUND_MAX = 5000
const COUNT_MAX = 1000
const REVISIONS_MAX = 5000

/** A top-level frame the turn changed, and its last layout check in the turn. */
export interface ChangedFrame {
  /** The kind of its artifact (`slides`, `canvas`, `image`). */
  kind: string
  changedAt: Date
  checkedAt: Date | null
  problems: number | null
  /**
   * Changed after its check, but the turn's last edit brought it back to what that check drew
   * (`restoredSince`, plan 103, Н4): checked, with that check's problems.
   */
  restored?: boolean
}

/** A revision of a block (`artifact_block_revisions`): what others saw of it from `at`. */
export interface BlockRevision {
  block: string
  rev: number
  /** SHA-256 of its checked text and properties. */
  sha256: string
  deleted: boolean
  parent: string | null
  rank: string
  at: Date
}

/** A write of the agent the check had not passed yet (`checking`): its revision comes later. */
export interface PendingWrite {
  block: string
  /** The revision it took; null — unknown. */
  rev: number | null
  at: Date
}

/**
 * Whether a frame changed after its check of this turn is now as that check drew it (plan 103,
 * Н4): every block of the frame, then or now, has the same revision state as at the check — the
 * same sha256 of its text and properties, the same parent and rank, or absent both times. The
 * state at the check is the last revision written by then; a write of this turn still pending at
 * the check (drawn, but its revision written later) makes it unknown, and unknown is not
 * restored; neither is a frame of which no revision since the check is read. Pure.
 *
 * `revisions` — of the artifact: each written after `checkedAt`, and the last one before it of
 * each such block; `pending` — the turn's writes still checking when written; `parents` — the
 * blocks of the artifact now (key → parent key).
 */
export function restoredSince(input: {
  frame: string
  checkedAt: Date
  revisions: readonly BlockRevision[]
  pending: readonly PendingWrite[]
  parents: ReadonlyMap<string, string | null>
}): boolean {
  const checkedAt = input.checkedAt.getTime()
  const topOf = (key: string): string => {
    let current = key
    for (let depth = 0; depth < 16; depth++) {
      const parent = input.parents.get(current)
      if (parent === undefined || parent === null) return current
      current = parent
    }
    return current
  }
  const byBlock = new Map<string, BlockRevision[]>()
  for (const revision of input.revisions) {
    const list = byBlock.get(revision.block) ?? []
    list.push(revision)
    byBlock.set(revision.block, list)
  }
  const last = (list: readonly BlockRevision[]) =>
    list.reduce<BlockRevision | null>(
      (best, each) => (best === null || each.rev > best.rev ? each : best),
      null,
    )
  const touched = new Set<string>(
    input.revisions
      .filter((revision) => revision.at.getTime() > checkedAt)
      .map((revision) => revision.block),
  )
  const pendingThen = input.pending.filter((write) => write.at.getTime() <= checkedAt)
  for (const write of pendingThen) touched.add(write.block)
  // A frame changed after its check has a revision since; none read is no proof.
  let seen = false
  for (const block of touched) {
    const list = byBlock.get(block) ?? []
    const then = last(list.filter((revision) => revision.at.getTime() <= checkedAt))
    const now = last(list)
    const inFrame =
      topOf(block) === input.frame ||
      (then !== null && (then.parent === null ? block : topOf(then.parent)) === input.frame)
    if (!inFrame) continue
    seen = true
    // Drawn as the agent's pending write, whose text no revision held at the check.
    if (
      pendingThen.some(
        (write) => write.block === block && (write.rev ?? Infinity) > (then?.rev ?? 0),
      )
    )
      return false
    const absentThen = then === null || then.deleted
    const absentNow = now === null || now.deleted
    if (absentThen && absentNow) continue
    if (absentThen || absentNow) return false
    if (then.sha256 !== now.sha256 || then.parent !== now.parent || then.rank !== now.rank)
      return false
  }
  return seen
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
  /**
   * The sha256 of the result addresses the platform's web search found in this turn
   * (`webSearchResultHash` form): a link among them is known from the results, not unopened.
   */
  found: ReadonlySet<string>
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

/** The hash of an address as mcp keeps the results of a search (`webSearchResultKey`); null — none. */
export function webSearchResultHash(address: string): string | null {
  const key = webSearchResultKey(address)
  return key === null ? null : createHash('sha256').update(key).digest('hex')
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

/**
 * The schemes of a contact: a link to call, write or open a dialog is no source (plan 103, Н4).
 * The extraction reads http(s) alone, so these never reach it; the list says what is a contact.
 */
export const CONTACT_SCHEMES: ReadonlySet<string> = new Set([
  'tel:',
  'mailto:',
  'sms:',
  'tg:',
  'viber:',
  'whatsapp:',
])

type OpensDialog = (segments: readonly string[]) => boolean
const telegram: OpensDialog = (segments) =>
  (segments.length === 1 && segments[0] !== 's') ||
  (segments.length === 2 && segments[0] === 'joinchat')
const always: OpensDialog = () => true

/**
 * The http(s) addresses of messengers, a closed list (plan 103, Н4): a host and which of its paths
 * open a dialog, a profile or an invitation. A post of a Telegram channel (`t.me/<channel>/<n>`,
 * `t.me/s/<channel>`) is a page one reads, still a source.
 */
const CONTACT_HOSTS: ReadonlyMap<string, OpensDialog> = new Map<string, OpensDialog>([
  ['t.me', telegram],
  ['telegram.me', telegram],
  ['telegram.dog', telegram],
  ['wa.me', always],
  ['chat.whatsapp.com', always],
  ['api.whatsapp.com', (segments) => segments[0] === 'send'],
  ['vk.me', always],
  ['invite.viber.com', always],
  ['viber.click', always],
  // MAX: a profile `max.ru/u/…`, an invitation to a chat `max.ru/join/…`.
  ['max.ru', (segments) => segments.length >= 2 && (segments[0] === 'u' || segments[0] === 'join')],
])

/** Whether an address is a contact (a phone, a mail, a dialog of a messenger), not a source. */
export function isContactUrl(address: string): boolean {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return false
  }
  if (CONTACT_SCHEMES.has(url.protocol.toLowerCase())) return true
  const host = hostOf(address)
  const opens = host === null ? undefined : CONTACT_HOSTS.get(host)
  return opens?.(url.pathname.split('/').filter((segment) => segment !== '')) ?? false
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
 * punctuation that ends a sentence, distinct; pictures and styles a block loads, the platform's
 * own hosts (`own` and their subdomains — a published page of the client) and contacts
 * (`isContactUrl`, plan 103, Н4) are left out.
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
      if (isContactUrl(raw)) continue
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
      (frame) =>
        frame.checkedAt !== null &&
        (frame.checkedAt.getTime() >= frame.changedAt.getTime() || frame.restored === true),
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
    const notOpened = evidence.urls.filter((url) => {
      if (evidence.given?.has(url) === true) return false
      const host = hostOf(url)
      return host !== null && !evidence.opened.has(host)
    })
    // Known from the results only when this turn's search found that very address (finding B).
    const snippet = notOpened.filter((url) => {
      const hash = evidence.found.size > 0 ? webSearchResultHash(url) : null
      return hash !== null && evidence.found.has(hash)
    }).length
    sources = {
      unopened: Math.min(notOpened.length - snippet, COUNT_MAX),
      snippet: Math.min(snippet, COUNT_MAX),
    }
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

type CallRow = { tool: unknown; ok: unknown; code: unknown }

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
        this.#sources(taskId, turn),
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
        document_id: string
        frame: string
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
      SELECT f.document_id::text AS document_id, f.frame, d.kind, f.changed_at, k.checked_at,
        k.problems
      FROM frames f
      JOIN chat_documents d ON d.id = f.document_id AND d.deleted_at IS NULL
      LEFT JOIN artifact_layout_checks k ON k.task_id = ${taskId}::uuid AND k.turn_no = ${turn}
        AND k.artifact_id = f.document_id AND k.frame = f.frame
      ORDER BY f.document_id, f.frame
      LIMIT ${FRAMES_MAX}`
    const stale = rows.filter(
      (row) => row.checked_at !== null && row.checked_at.getTime() < row.changed_at.getTime(),
    )
    const restored =
      stale.length === 0 ? new Set<string>() : await this.#restored(taskId, turn, stale)
    return rows.map((row) => ({
      kind: row.kind,
      changedAt: row.changed_at,
      checkedAt: row.checked_at,
      problems: row.problems,
      ...(restored.has(`${row.document_id}/${row.frame}`) ? { restored: true } : {}),
    }))
  }

  /**
   * The frames changed after their check whose last edit brought them back to what the check drew
   * (plan 103, Н4), as `<artifact>/<frame>`: the revisions of their artifacts since the earliest
   * check (and the last one before it of each block), the turn's writes still checking, the tree
   * of blocks now. A bound reached is no proof: nothing is restored then.
   */
  async #restored(
    taskId: string,
    turn: number,
    stale: readonly { document_id: string; frame: string; checked_at: Date | null }[],
  ): Promise<Set<string>> {
    const since = new Map<string, Date>()
    for (const row of stale) {
      const at = row.checked_at!
      const earlier = since.get(row.document_id)
      if (earlier === undefined || at < earlier) since.set(row.document_id, at)
    }
    const ids = [...since.keys()]
    const times = ids.map((id) => since.get(id)!.toISOString())
    const { db } = this.#deps
    const [revisions, pending, tree] = await Promise.all([
      db.$queryRaw<
        {
          artifact_id: string
          block_key: string
          rev: number
          sha256: string
          deleted: boolean
          parent_key: string | null
          rank: string
          created_at: Date
        }[]
      >`
        WITH since AS (
          SELECT * FROM unnest(${ids}::uuid[], ${times}::timestamptz[]) AS s(artifact_id, at)
        ), later AS (
          SELECT r.artifact_id, r.block_key, r.rev, r.sha256, r.deleted, r.parent_key, r.rank, r.created_at
          FROM artifact_block_revisions r
          JOIN since s ON s.artifact_id = r.artifact_id AND r.created_at > s.at
        ), earlier AS (
          SELECT DISTINCT ON (r.artifact_id, r.block_key)
            r.artifact_id, r.block_key, r.rev, r.sha256, r.deleted, r.parent_key, r.rank, r.created_at
          FROM artifact_block_revisions r
          JOIN since s ON s.artifact_id = r.artifact_id AND r.created_at <= s.at
          WHERE (r.artifact_id, r.block_key) IN (SELECT artifact_id, block_key FROM later)
          ORDER BY r.artifact_id, r.block_key, r.rev DESC
        )
        SELECT artifact_id::text AS artifact_id, block_key, rev, sha256, deleted, parent_key,
          rank, created_at
        FROM (SELECT * FROM later UNION ALL SELECT * FROM earlier) v
        LIMIT ${REVISIONS_MAX}`,
      db.$queryRaw<
        { artifact_id: string; block_key: string; new_rev: number | null; created_at: Date }[]
      >`
        SELECT o.artifact_id::text AS artifact_id, o.block_key, o.new_rev, o.created_at
        FROM artifact_ops o
        WHERE o.task_id = ${taskId}::uuid AND o.turn_no = ${turn} AND o.actor <> 'user'
          AND o.result = 'checking' AND o.block_key IS NOT NULL
          AND o.artifact_id = ANY(${ids}::uuid[])
        LIMIT ${REVISIONS_MAX}`,
      db.$queryRaw<{ document_id: string; section_key: string; parent_key: string | null }[]>`
        SELECT t.document_id::text AS document_id, t.section_key, t.parent_key
        FROM chat_document_sections t
        WHERE t.document_id = ANY(${ids}::uuid[])
        LIMIT ${REVISIONS_MAX}`,
    ])
    const out = new Set<string>()
    if (
      revisions.length >= REVISIONS_MAX ||
      pending.length >= REVISIONS_MAX ||
      tree.length >= REVISIONS_MAX
    )
      return out
    for (const row of stale) {
      const id = row.document_id
      const restored = restoredSince({
        frame: row.frame,
        checkedAt: row.checked_at!,
        revisions: revisions
          .filter((each) => each.artifact_id === id)
          .map((each) => ({
            block: each.block_key,
            rev: each.rev,
            sha256: each.sha256,
            deleted: each.deleted,
            parent: each.parent_key,
            rank: each.rank,
            at: each.created_at,
          })),
        pending: pending
          .filter((each) => each.artifact_id === id)
          .map((each) => ({ block: each.block_key, rev: each.new_rev, at: each.created_at })),
        parents: new Map(
          tree
            .filter((each) => each.document_id === id)
            .map((each) => [each.section_key, each.parent_key] as const),
        ),
      })
      if (restored) out.add(`${id}/${row.frame}`)
    }
    return out
  }

  async #sources(taskId: string, turn: number): Promise<SourceEvidence | null> {
    const { db } = this.#deps
    const [messages, blocks, calls, opened, commands, requests, found] = await Promise.all([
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
      // tools of the cloud browser, in any turn of the chat: a page the cloud
      // browser opened in an earlier turn may be the source of this answer.
      db.$queryRaw<CallRow[]>`
        SELECT o.ev->>'tool' AS tool, o.ev->'ok' AS ok, o.ev->>'code' AS code
        FROM task_events e
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(e.payload->'events') = 'array' THEN e.payload->'events'
          ELSE '[]'::jsonb END) AS o(ev)
        WHERE e.task_id = ${taskId}::uuid AND e.type = 'turn.output'
          AND o.ev->>'type' = 'tool_call' AND o.ev->>'tool' IN (${Prisma.join([...BROWSER_TOOLS])})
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
      // The hashes of the result addresses the platform's search found in this turn (finding B).
      db.$queryRaw<{ hash: string | null }[]>`
        SELECT DISTINCT h.hash FROM web_search_calls c
        CROSS JOIN LATERAL unnest(c.result_url_hashes) AS h(hash)
        WHERE c.task_id = ${taskId}::uuid AND c.turn_no = ${turn} AND c.status = 'ok'
        LIMIT ${FOUND_MAX}`,
    ])
    const own = this.#deps.ownHosts ?? []
    const texts = [
      ...messages.map((row) => row.message ?? ''),
      ...blocks.map((row) => row.text ?? ''),
    ]
    const urls = sourceUrlsOf(texts, own)
    if (urls.length === 0) return null
    const good = (call: CallRow) => call.ok === true && call.code === null
    const named = (tools: ReadonlySet<string>) =>
      calls.some((call) => typeof call.tool === 'string' && tools.has(call.tool) && good(call))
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
      found: new Set(found.flatMap((row) => (row.hash === null ? [] : [row.hash]))),
      browsed: named(BROWSER_TOOLS),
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
