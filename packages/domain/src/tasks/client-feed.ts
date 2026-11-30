import { z } from 'zod'

import {
  feedArtifactLeftPayloadSchema,
  feedArtifactPayloadSchema,
  feedDocLeftPayloadSchema,
  feedDocPayloadSchema,
  feedDocTouchPayloadSchema,
  feedPageChangePayloadSchema,
  feedPageLeftPayloadSchema,
  feedPagePayloadSchema,
  pageChanges,
  pageLinkWarningSchema,
  pageKinds,
  pageLeftReasons,
} from '../pages/feed.ts'
import {
  feedMemoryChangePayloadSchema,
  feedMemoryLeftPayloadSchema,
  memoryChangeActions,
  memoryLeftReasons,
} from '../memory/feed.ts'
import { memoryChangeKinds, memoryKinds } from '../memory/schemas.ts'
import {
  appearanceAreas,
  appearanceChangeOutcomes,
  appearanceChangeReasons,
  feedAppearanceChangePayloadSchema,
} from '../appearance/feed.ts'
import {
  appearancePresetIds,
  appearanceSchemes,
  backgroundKinds,
  HEX,
  motionPresetIds,
  patternIds,
} from '../appearance/schema.ts'
import {
  feedRepoActionPayloadSchema,
  feedRepoChangesPayloadSchema,
  feedRepoLeftPayloadSchema,
  feedRepoProposalPayloadSchema,
  repoActionKinds,
  repoActionStates,
  repoLeftReasons,
} from '../repo/feed.ts'
import { pagePathSchema } from '../pages/path.ts'
import { pageSlugSchema } from '../pages/slug.ts'
import {
  feedScheduleChangePayloadSchema,
  feedScheduleLeftPayloadSchema,
  scheduleChangeActions,
  scheduleLeftActions,
  scheduleLeftReasons,
} from '../schedule/feed.ts'
import {
  canonicalTimezone,
  DEFAULT_SCHEDULE_TIMEZONE,
  scheduleTriggerListSchema,
  type ScheduleTrigger,
} from '../schedule/triggers.ts'

import { attachmentLimits } from '../attachments/rules.ts'
import {
  browserHelpReasons,
  browserPlatformQuestionReasons,
  browserScreenshotLimits,
  browserSessionLimits,
} from '../browser/session.ts'
import { chatModelSchema, defaultChatModel } from '../llm/chat-model.ts'
import { reasoningEffortSchema, reasoningEfforts } from '../llm/model-class.ts'
import { agentOutputLimits } from '../ports/agent-driver.ts'
import { historicFeedCommandIds } from '../chat/chat-commands.ts'
import { releaseOutcomes, versionBumps, versionTagSchema } from './feed-history.ts'
import { outboxFileNameSchema, outboxLimits } from './chat-files.ts'
import { FEED_FAILURE_FALLBACK, feedFailureCodes } from './client-feed-failures.ts'
import {
  FEED_REQUEST_TEXT_LIMIT,
  feedText,
  hasVisibleText,
  isFeedText,
  looksLikeSecret,
} from './client-feed-text.ts'
import { chatProjectSchema } from '../projects/schemas.ts'
import {
  feedVkActionPayloadSchema,
  feedVkProposalPayloadSchema,
  vkActionKinds,
  vkActionStates,
} from '../vk/feed.ts'
import { vkLimits } from '../vk/limits.ts'
import {
  feedMailLeftPayloadSchema,
  feedMailSentPayloadSchema,
  mailLeftReasons,
} from '../agent-mail/feed.ts'
import { agentMailLimits } from '../agent-mail/limits.ts'
import { PLAIN_CHAT, taskRequirementsSchema } from './task-requirements.ts'
import { taskStatuses } from './task-status.ts'
import { feedFactsPayloadSchema, readFeedFacts } from './feed-facts.ts'

/**
 * The customer-facing feed of a task — docs/research/2026-10-client-feed/feed-design.md
 * (confirmed by the owner on 11.10.2026). Rows of `task_events` with a `feed.*` type are the
 * only ones a customer ever reads. Schemas and pure helpers only: who writes a row and when is
 * the business of the writers (web, the turn journal, the turn handler).
 *
 * Two schemas per type. Writing is strict: closed enums, no extra keys, free text in exactly
 * four fields (`request.text`, `question.intro`, `question.questions[].text` with its
 * `options[]`, `result.message`), the agent's words of a `browser` question (`question.message`),
 * the titles of objects the platform read on the site (`objects[].title`) and the name of a file
 * the agent made (`file.name`) — everything else is a number, an enum, an id or an address, so nothing raw (a failure reason, a path, a
 * command) can reach the customer. Reading is tolerant: rows are immutable and outlive the code
 * that wrote them.
 *
 * The vocabulary names no agent shell, CMS or provider (CLAUDE.md, rule 8).
 */
export const feedEventTypes = [
  'feed.request',
  'feed.step',
  'feed.question',
  'feed.result',
  'feed.failure',
  'feed.cancelled',
  // docs/plan/53-chat-preview-release.md: a candidate shown, the client's decision, the release.
  'feed.candidate',
  'feed.decision',
  'feed.release',
  // «Обновить» (`/update`) that left no new revision: what came of it (Р27).
  'feed.update',
  // «Отменить выпуск» (docs/plan/53, «Отмена выпуска»): the confirmation and the outcome.
  'feed.undo',
  // A snapshot of the task's browser for the client (`web_screenshot`, docs/plan/57, Б20).
  'feed.screenshot',
  // `/undo` took the last turn back (docs/plan/61-chats-first.md, §5.14).
  'feed.rewind',
  // `/redo` brought it back: the two rows are read as if neither were there.
  'feed.redo',
  // The client changed a file in «Терминал» of the chat (06.11.2026): what came of it.
  'feed.edit',
  // A file the agent made for the client in its turn (docs/plan/66-chat-visuals.md, В8).
  'feed.file',
  // What the agent left for the client did not all reach the chat (docs/plan/66, В8).
  'feed.file_left',
  // A page the agent published got its version (docs/plan/69-pages.md, Ст23).
  'feed.page',
  // A publication of the turn did not come true (docs/plan/69-pages.md, Ст6).
  'feed.page_left',
  // The agent changed a page of a site: to the trash, back, renamed or moved (plan 73, Дер23).
  'feed.page_change',
  // A document the agent set up, a change of it, sections the end of a turn sent back (Ст22, Ст19).
  'feed.doc',
  'feed.doc_touch',
  'feed.doc_left',
  // An artifact the turn created or changed, and writes the check sent back (plan 88, Ар46, Ар19).
  'feed.artifact',
  'feed.artifact_left',
  // What the end of a pass did with the notes of memory the agent reserved, and a note it did not
  // keep (docs/plan/84-projects.md, ПР18).
  'feed.memory_change',
  'feed.memory_left',
  // What a turn of a chat with a repository left in its branch, and changes it did not keep
  // (docs/plan/84-projects.md, ПР12, ПР26).
  'feed.repo_changes',
  'feed.repo_left',
  // The agent proposes a merge request, and what a button of the client did (ПР13, ПР14).
  'feed.repo_proposal',
  'feed.repo_action',
  // A scheduled task the agent created, changed, paused, resumed or deleted at the end of its
  // turn, and one it could not (docs/plan/82-scheduled-tasks.md, Зп33, Зп35).
  'feed.schedule_change',
  'feed.schedule_left',
  // The agent proposes a post or a reply in a VK community, and what the client's button did
  // (docs/plan/99-vk-community.md, §3.3).
  'feed.vk_proposal',
  'feed.vk_action',
  // An email the agent composed and core queued to the chat author's verified email, or why one
  // was not sent (docs/plan/107-agent-mail.md, Пч4, Пч5).
  'feed.mail_sent',
  'feed.mail_left',
  // What the end of a pass did with the changes of the cabinet's look the agent reserved
  // (docs/plan/109-appearance.md, §C.4).
  'feed.appearance_change',
  // What the platform itself found unchecked in a completed turn: frames the layout check did not
  // pass since their change, links to pages the agent did not open (plan 101, С2, ОН13).
  'feed.facts',
] as const
export type FeedEventType = (typeof feedEventTypes)[number]

/** Every customer-visible type carries this prefix; the database CHECK relies on it. */
export const FEED_TYPE_PREFIX = 'feed.'
/** The only payload version so far. A removed field or a changed meaning takes a new one. */
export const FEED_VERSION = 1

export const feedLimits = Object.freeze({
  /** A payload as UTF-8 JSON. */
  payloadBytes: 32 * 1024,
  requestText: FEED_REQUEST_TEXT_LIMIT,
  attachments: attachmentLimits.perMessage,
  turn: 999_999,
  intro: agentOutputLimits.clientMessage,
  message: agentOutputLimits.clientMessage,
  questions: agentOutputLimits.questions,
  question: agentOutputLimits.question,
  questionOptions: agentOutputLimits.questionOptions,
  questionOption: agentOutputLimits.questionOption,
  filesChanged: 10_000,
  /** Rows of one `task.feed` answer. */
  page: 200,
  title: 120,
  /** The agent's words of its `web_help` request; a `browser` question holds up to `message`. */
  helpMessage: browserSessionLimits.helpChars,
  /**
   * Objects of the site a result, a failure or a cancellation names (docs/plan/57, Б23, Б24).
   * With the titles and the addresses below, twenty of them and the longest message still keep
   * a payload under 32 KiB.
   */
  objects: 20,
  objectTitle: 120,
  /** An address of an object: ASCII, as `URL.href` writes it. */
  objectUrl: 400,
})
const limits = feedLimits

// Kinds a row may be written with today. `revision` — words to a dialog that waits with a
// candidate; `command` — a command of the chat (docs/plan/53-chat-preview-release.md, Р6, Р34);
// `continue` — «Продолжить» after a question of the platform about credits (Р8), the kind the
// design reserved for it; `resume` — «Продолжить работу агента» of a task in the browser
// (docs/plan/57-browser-tasks.md, Б16); `agent_command` — a command that is a pass of the agent on
// the platform's words: paid and moving the dialog on, unlike `command` (docs/plan/61, §5.2);
// `queued` — words the client wrote while the agent worked, sent by core when the pass ended
// (docs/plan/75-chat-input-output.md, ВВ1, ВВ2); `interrupt` — «Отправить сейчас» of them: the
// pass under way stops and the next one starts with them (ВВ4).
export const feedRequestKinds = [
  'first',
  'answer',
  'retry',
  'revision',
  'command',
  'continue',
  'resume',
  'agent_command',
  'queued',
  'interrupt',
] as const
export type FeedRequestKind = (typeof feedRequestKinds)[number]

/**
 * A stage of work the customer understands; `code` — the code of the project was loaded, for a
 * task with a repository (docs/plan/61-chats-first.md, §5.8); `site` and `files` wait for trusted
 * sources.
 */
export const feedSteps = ['code', 'work', 'save', 'site', 'files'] as const
export const feedStepSchema = z.enum(feedSteps)
export type FeedStep = z.infer<typeof feedStepSchema>

export const feedQuestionKinds = ['agent', 'ceiling', 'browser'] as const
export type FeedQuestionKind = (typeof feedQuestionKinds)[number]
export const feedCeilingReasons = ['step', 'credits', 'gift', 'attempts'] as const
export type FeedCeilingReason = (typeof feedCeilingReasons)[number]

/**
 * Why a `browser` question stops the work (docs/plan/57-browser-tasks.md, Б23): the agent asked
 * the customer to act in the browser of the task — sign in, pass a check, confirm, something
 * else it names (`web_help`) —, or the platform found the customer in control of the browser, or
 * nothing the task saved was confirmed on the site.
 */
export const feedBrowserReasons = [
  ...browserHelpReasons,
  ...browserPlatformQuestionReasons,
] as const
export type FeedBrowserReason = (typeof feedBrowserReasons)[number]

/**
 * An object of the site the platform names in a result, a failure or a cancellation of a task in
 * the browser (Б23, Б24): a post or a page, as its check read it there.
 */
export const feedObjectKinds = ['post', 'page'] as const
export type FeedObjectKind = (typeof feedObjectKinds)[number]
/**
 * The state read on the site, never the agent's word; `missing` — the site has no such object;
 * `unconfirmed` — the task saved it, but its state could not be read there or has no name here.
 */
export const feedObjectStatuses = [
  'published',
  'scheduled',
  'draft',
  'pending',
  'private',
  'trashed',
  'missing',
  'unconfirmed',
] as const
export type FeedObjectStatus = (typeof feedObjectStatuses)[number]

/**
 * What the platform knows about the site. Trusted: written from the platform's own records,
 * never from the agent's words. A result never says `restored`, a failure never `changed`.
 *
 * A chat without a project has no site to speak of (docs/plan/61-chats-first.md, К18): `none`, or
 * in a failure and a cancellation `elsewhere` once anyone acted in its browser. A result stays
 * `none` then: any click counts, and the agent tells of its own actions itself.
 */
export const feedSiteStates = [
  'unchanged',
  'changed',
  'restored',
  'check',
  'none',
  'elsewhere',
] as const
export type FeedSiteState = (typeof feedSiteStates)[number]
const resultSites = ['unchanged', 'changed', 'check', 'none'] as const
const endedSites = ['unchanged', 'restored', 'check', 'none', 'elsewhere'] as const
/** `/undo` gives back the session and the files, never what the task left on a site. */
const rewindSites = ['unchanged', 'check', 'none', 'elsewhere'] as const

/**
 * What a failure or a cancellation says of the site. A chat has no site since plan 83
 * (docs/plan/83-remove-projects.md), so that is only what was done in its browser, on sites of
 * others (`taskHasProductionWrites`): `elsewhere`, or `none`. A result always says `none`.
 */
export const feedEndedSiteOf = (writes: boolean): 'none' | 'elsewhere' =>
  writes ? 'elsewhere' : 'none'

/** What became of the held credits; null — not known or not applicable. Trusted. */
export const feedCreditsStates = ['returned', 'expired'] as const
export type FeedCreditsState = (typeof feedCreditsStates)[number]

/**
 * The status a result moved the task to: `awaiting_user` — a pass of a dialog with a repository
 * that changed nothing and asked nothing: the dialog stays open for the client's next words
 * (owner's decision of 26.10.2026, «не закрывай чат»).
 */
export const feedResultNexts = ['done', 'awaiting_approval', 'awaiting_user'] as const
export type FeedResultNext = (typeof feedResultNexts)[number]
/**
 * The status a failure moved the task to: `awaiting_approval` — the dialog kept its candidate
 * and its preview, and waits (docs/plan/53, «Попробовать ещё (18.10)»); `awaiting_user` — a
 * dialog without one stays open: the client writes «продолжи» or anything else, and the agent
 * goes on (owner's decision of 28.10.2026, «никогда не завершай диалог, если произошла
 * ошибка»). `failed` — rows of before that decision.
 */
export const feedFailureNexts = ['failed', 'awaiting_approval', 'awaiting_user'] as const
export type FeedFailureNext = (typeof feedFailureNexts)[number]
const changeTypes = ['code', 'content', 'mixed', 'none'] as const
const risks = ['low', 'medium', 'high'] as const

export const feedCancelledBys = [
  'not_available',
  'queue_timeout',
  'customer',
  'declined',
  'stopped',
  'no_answer',
] as const
export type FeedCancelledBy = (typeof feedCancelledBys)[number]

// Nineteen digits reach past a bigint, and PostgreSQL answers that with an error of its own.
// Digits without leading zeros of the same length compare as text. No BigInt(): a refinement
// also runs on a string the pattern has already refused.
const MAX_BIGINT = '9223372036854775807'
const fitsBigint = (digits: string) =>
  digits.length < MAX_BIGINT.length || (digits.length === MAX_BIGINT.length && digits <= MAX_BIGINT)

/** `task_events.id` of a feed row: a bigint as a string of digits. */
export const feedEventIdSchema = z
  .string()
  .regex(/^[1-9]\d{0,18}$/)
  .refine(fitsBigint, 'out of bigint range')
/** The cursor of a reader: the id of the last row seen, `0` before the first. */
export const feedCursorSchema = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,18})$/)
  .refine(fitsBigint, 'out of bigint range')

// A transaction id of PostgreSQL (xid8): an unsigned 64-bit number.
const MAX_XID8 = '18446744073709551615'
const fitsXid8 = (digits: string) =>
  digits.length < MAX_XID8.length || (digits.length === MAX_XID8.length && digits <= MAX_XID8)

/** Transactions open at a read that a cursor names one by one; more — it names their oldest. */
export const FEED_CURSOR_OPEN_TRANSACTIONS = 64

const XID = '(?:0|[1-9]\\d{0,19})'
const FEED_READ_CURSOR = new RegExp(
  `^(?:0|[1-9]\\d{0,18})(?:\\.${XID}(?:\\.${XID}(?:_${XID}){0,${FEED_CURSOR_OPEN_TRANSACTIONS - 1}})?)?$`,
)

/**
 * The cursor of a reader of the feed (`task.feed`): `<id>.<bound>[.<open>_<open>…]` — the id of
 * the last row seen, the first transaction id not yet given out when it was read
 * (`pg_snapshot_xmax`) and the transactions still open then (`pg_snapshot_xip`). A row with a
 * smaller id may commit after a larger one: the rows the read could not see are exactly those of
 * the open transactions and of the ones that began after it, and the next read takes them again,
 * whatever their ids — never a row it saw. More open transactions than
 * `FEED_CURSOR_OPEN_TRANSACTIONS`: the bound is the oldest of them and none is named. `0` before
 * the first; a cursor without the dot is an id alone, as before 18.11.2026 (docs/plan/86-speedups.md).
 */
export const feedReadCursorSchema = z
  .string()
  .regex(FEED_READ_CURSOR)
  .refine((cursor) => {
    const [id = '', bound, open] = cursor.split('.')
    return (
      fitsBigint(id) &&
      (bound === undefined || fitsXid8(bound)) &&
      (open === undefined || open.split('_').every(fitsXid8))
    )
  }, 'out of range')

/**
 * The parts of a cursor of `feedReadCursorSchema`: the id, and the transactions whose rows the
 * read did not see — every one from `bound` on and the ones `open` names. null — an id alone.
 */
export function feedCursorParts(cursor: string): {
  id: string
  unseen: { bound: string; open: string[] } | null
} {
  const [id = '0', bound, open] = cursor.split('.')
  return {
    id,
    unseen: bound === undefined ? null : { bound, open: open ? open.split('_') : [] },
  }
}

const version = z.literal(FEED_VERSION)
const turnNo = z.number().int().min(1).max(limits.turn)
const count = z.number().int().nonnegative()

// The customer's own words: stored as written, so what cannot be stored is refused, not removed.
const forbiddenInRequest = /[^\P{Cc}\n\t]/u
const requestText = z
  .string()
  .trim()
  .min(1)
  // Aborts: the checks below are not run on a text of any length.
  .max(limits.requestText, { abort: true })
  .refine((text) => !forbiddenInRequest.test(text), 'control characters are not allowed')
  // Half of a surrogate pair: jsonb would refuse the row.
  .refine((text) => text.isWellFormed(), 'ill-formed text is not allowed')
  .refine(hasVisibleText, 'the request has no visible characters')
  // A backstop for a writer that forgot the check: the procedures call looksLikeSecret()
  // themselves to answer in the customer's words. The message never repeats the text.
  .refine((text) => !looksLikeSecret(text), 'looks like a password or a key')

/** The agent's words: a row stores only what feedText() leaves unchanged, with something to read. */
const agentText = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine(isFeedText, 'expected text passed through feedText()')
    .refine(hasVisibleText, 'the text has no visible characters')

// An address of an object: http(s) as `URL.href` writes it — ASCII, so its bytes are its length —
// and without a name or a password in it.
const objectUrl = z
  .url({ protocol: /^https?$/ })
  .max(limits.objectUrl)
  .regex(/^[!-~]+$/, 'expected an address as URL.href writes it')
  // Checks after a failed one still run: what is not an address is refused above.
  .refine((url) => {
    if (!URL.canParse(url)) return true
    const parsed = new URL(url)
    return parsed.username === '' && parsed.password === ''
  }, 'an address carries no credentials')

/** A title as the site holds it, on one line: what feedObjectOf() leaves. */
const objectTitle = agentText(limits.objectTitle).refine(
  (title) => !title.includes('\n'),
  'expected one line',
)

/** `objects[]` of a result, a failure or a cancellation: trusted, read by the platform. */
export const feedObjectSchema = z.strictObject({
  kind: z.enum(feedObjectKinds),
  /** null — the object has no title to show. */
  title: objectTitle.nullable(),
  status: z.enum(feedObjectStatuses),
  /** Where a visitor sees it; absent when it has no public address, as a draft. */
  url: objectUrl.optional(),
  /** Where it is edited on the site. */
  editUrl: objectUrl.optional(),
})
export type FeedObject = z.infer<typeof feedObjectSchema>
const objects = z.array(feedObjectSchema).max(limits.objects).optional()

const urlOf = (raw: string | null | undefined): string | undefined => {
  if (typeof raw !== 'string' || !URL.canParse(raw)) return undefined
  const href = new URL(raw).href
  return objectUrl.safeParse(href).success ? href : undefined
}

/**
 * An object as the platform read it on the site, made fit for a row: the title through
 * feedText() on one line, cut to its limit by whole characters (null when nothing is left to
 * read); an address as `URL.href` writes it, left out when it is not http(s), carries
 * credentials or is too long.
 */
export function feedObjectOf(read: {
  kind: FeedObjectKind
  status: FeedObjectStatus
  title: string | null
  url?: string | null
  editUrl?: string | null
}): FeedObject {
  let title: string | null = null
  if (typeof read.title === 'string') {
    // Cut before feedText(): NFC of an unbounded text takes time.
    const shown = feedText(read.title.slice(0, limits.objectTitle * 4))
      .replace(/\s+/gu, ' ')
      .trim()
    let cut = ''
    for (const char of shown) {
      if (cut.length + char.length > limits.objectTitle) break
      cut += char
    }
    cut = cut.trim()
    title = objectTitle.safeParse(cut).success ? cut : null
  }
  const url = urlOf(read.url)
  const editUrl = urlOf(read.editUrl)
  return {
    kind: read.kind,
    title,
    status: read.status,
    ...(url === undefined ? {} : { url }),
    ...(editUrl === undefined ? {} : { editUrl }),
  }
}

/**
 * The commands a `feed.request` of the kind `command` is written with: every command of the server
 * but «Попробовать ещё», whose press is a row of its own kind (`retry`). What the page runs by
 * itself leaves no row.
 */
export const feedCommandIds = historicFeedCommandIds
export type FeedCommandId = (typeof feedCommandIds)[number]

/** The commands that are a pass of the agent: `feed.request` of the kind `agent_command`. */
export const feedAgentCommandIds = ['init', 'compact'] as const satisfies readonly FeedCommandId[]
export type FeedAgentCommandId = (typeof feedAgentCommandIds)[number]

const requestBase = {
  v: version,
  /** The name and the address are not stored: the name is looked up when the row is shown. */
  authorId: z.uuid(),
  /** Invented by the browser: a repeated request is recognised by it. */
  requestId: z.uuid(),
}
// Files come with words. Design reading: a retry is a press, so it carries none.
const attachments = z.array(z.uuid()).max(limits.attachments).optional()

/** `feed.request` v1 — what the customer wrote or pressed. */
export const feedRequestPayloadSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...requestBase,
    kind: z.literal('first'),
    text: requestText,
    attachments,
  }),
  z.strictObject({
    ...requestBase,
    kind: z.literal('answer'),
    text: requestText,
    attachments,
    /**
     * The `feed.question` row this answers, or the `feed.result` or `feed.failure` that left the
     * dialog open (`next: 'awaiting_user'`, owner's decisions of 26.10.2026 and 28.10.2026), or
     * the `feed.rewind` it waits after.
     */
    answersEventId: feedEventIdSchema,
  }),
  // «Попробовать ещё» is a press, not a message.
  z.strictObject({
    ...requestBase,
    kind: z.literal('retry'),
    /**
     * The `feed.failure` row this answers: one attempt may fail twice, a row only once.
     * `task.retry` always writes it; optional only for the frozen sample of the design, written
     * before the procedure existed.
     */
    failureEventId: feedEventIdSchema.optional(),
  }),
  // Words to a dialog that waits with a candidate: a new pass on top of it.
  z.strictObject({
    ...requestBase,
    kind: z.literal('revision'),
    text: requestText,
    attachments,
    /** The candidate revision the words are about. */
    candidateRevision: z.number().int().min(1).max(limits.turn),
  }),
  // A command of the chat: a press, never words for the agent.
  z.strictObject({ ...requestBase, kind: z.literal('command'), command: z.enum(feedCommandIds) }),
  // «Продолжить» is a press: the next attempt with a reserve of its own (Р8).
  z.strictObject({
    ...requestBase,
    kind: z.literal('continue'),
    /** The `feed.question` of the kind `ceiling` this answers. */
    questionEventId: feedEventIdSchema,
  }),
  // «Продолжить работу агента» (docs/plan/57, Б16): the customer gave the browser back to the
  // agent. A press: no words, nothing else.
  z.strictObject({ ...requestBase, kind: z.literal('resume') }),
  // A command the agent carries out on the words of the platform (docs/plan/61, §5.2, §5.14).
  z.strictObject({
    ...requestBase,
    kind: z.literal('agent_command'),
    command: z.enum(feedAgentCommandIds),
  }),
  // Words of the queue of the chat, written by core when the pass they waited for ended (ВВ2):
  // they answer whatever that pass came to, so they name no row. `requestId` — the id the
  // browser gave the words when it queued them.
  z.strictObject({
    ...requestBase,
    kind: z.literal('queued'),
    text: requestText,
    attachments,
  }),
  // «Отправить сейчас» (ВВ4): a press, the words follow as `queued` once the pass has stopped.
  z.strictObject({ ...requestBase, kind: z.literal('interrupt') }),
  // «Исправить» on a note of an artifact (docs/plan/98-quick-edits.md): an attempt of the quick
  // task, answered by core with one model call, never by a pass of the agent. The text is what
  // the feed of «Быстрые правки» shows: «Исправить по заметке: «…»».
  z.strictObject({ ...requestBase, kind: z.literal('quick_edit'), text: requestText }),
])
export type FeedRequestPayload = z.infer<typeof feedRequestPayloadSchema>

/**
 * The kinds of `feed.request` a pass of the agent answers (`turn.run`). A command press and
 * «Отправить сейчас» enqueue none. Every kind is in one list or the other (a test checks it).
 */
export const feedPassRequestKinds = [
  'first',
  'answer',
  'continue',
  'resume',
  'agent_command',
  'queued',
  'retry',
  'revision',
] as const satisfies readonly FeedRequestPayload['kind'][]
export const feedPresslessRequestKinds = [
  'command',
  'interrupt',
  // A quick edit is answered by core, not by `turn.run` (plan 98).
  'quick_edit',
] as const satisfies readonly FeedRequestPayload['kind'][]

/** `feed.step` v1 — the work reached a stage. No text, no path, no counter. */
export const feedStepPayloadSchema = z.strictObject({
  v: version,
  turn: turnNo,
  /** `tasks.attempt` when written; informational. */
  attempt: z.number().int().min(1),
  step: feedStepSchema,
})
export type FeedStepPayload = z.infer<typeof feedStepPayloadSchema>

/**
 * `feed.question` v1 — the customer's answer is needed. The agent asks in words; the platform
 * asks about credits with a reason and three numbers, its text comes from the catalogue.
 */
export const feedQuestionPayloadSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    v: version,
    kind: z.literal('agent'),
    turn: turnNo,
    intro: agentText(limits.intro),
    questions: z
      .array(
        z.strictObject({
          text: agentText(limits.question),
          // The design bounds only the length; an empty option could not be a button.
          options: z.array(agentText(limits.questionOption)).max(limits.questionOptions),
        }),
      )
      .min(1)
      .max(limits.questions),
  }),
  z.strictObject({
    v: version,
    kind: z.literal('ceiling'),
    turn: turnNo,
    reason: z.enum(feedCeilingReasons),
    /** Credits: spent on the task, held for it, left of the hold. */
    spent: count,
    held: count,
    left: count,
  }),
  // A task in the browser waits for the customer (docs/plan/57, Б23); the text comes from the
  // catalogue by the reason.
  z.strictObject({
    v: version,
    kind: z.literal('browser'),
    turn: turnNo,
    reason: z.enum(feedBrowserReasons),
    /**
     * The agent's own words: its `web_help` request, or its `client_message` under a question of
     * the platform; shown under the catalogue text.
     */
    message: agentText(limits.message).optional(),
  }),
])
export type FeedQuestionPayload = z.infer<typeof feedQuestionPayloadSchema>

/** `feed.result` v1 — what this turn came to. No paths and no summary. */
export const feedResultPayloadSchema = z.strictObject({
  v: version,
  turn: turnNo,
  message: agentText(limits.message),
  site: z.enum(resultSites),
  /** The status this result moved the task to: stored, not derived again. */
  next: z.enum(feedResultNexts),
  /** Trusted count of files in the published candidate, or null when it is not known. */
  filesChanged: z.number().int().min(0).max(limits.filesChanged).nullable(),
  // The agent's own claims, informational: nothing about the site is said on their word.
  changeType: z.enum(changeTypes),
  needsApproval: z.boolean(),
  risk: z.enum(risks),
  /** What a task in the browser left on the site, as the platform confirmed it there (Б23). */
  objects,
})
export type FeedResultPayload = z.infer<typeof feedResultPayloadSchema>

/** `feed.failure` v1 — a code and two trusted facts; the reason text never gets here. */
export const feedFailurePayloadSchema = z.strictObject({
  v: version,
  /** null — the failure came before a turn was opened. */
  turn: turnNo.nullable(),
  code: z.enum(feedFailureCodes),
  site: z.enum(endedSites),
  credits: z.enum(feedCreditsStates).nullable(),
  /** The status the failure moved the task to; absent in rows of before 18.10.2026 — `failed`. */
  next: z.enum(feedFailureNexts).optional(),
  /** What a task in the browser had saved on the site, as the platform found it there (Б24). */
  objects,
  /**
   * Only with `usage_limit`: the window of the workspace that stopped the pass and its reset
   * (plan 71), so the row says when the work goes on.
   */
  window: z.strictObject({ kind: z.enum(['5h', 'week']), resetsAt: z.iso.datetime() }).optional(),
})
export type FeedFailurePayload = z.infer<typeof feedFailurePayloadSchema>

/** `feed.cancelled` v1 — the task was stopped. */
export const feedCancelledPayloadSchema = z.strictObject({
  v: version,
  turn: turnNo.nullable(),
  by: z.enum(feedCancelledBys),
  /** Who cancelled, when a person did. */
  authorId: z.uuid().optional(),
  site: z.enum(endedSites),
  credits: z.enum(feedCreditsStates).nullable(),
  /** What a task in the browser had saved on the site, as the platform found it there (Б24). */
  objects,
})
export type FeedCancelledPayload = z.infer<typeof feedCancelledPayloadSchema>

const count999 = z.number().int().min(0).max(limits.filesChanged)
const revisionNo = z.number().int().min(1).max(limits.turn)

/**
 * `feed.candidate` v1 — a pass left changes to look at and release (Р5, Р6). Trusted counts
 * and the proposed number; the files themselves are in the panel, never in the feed.
 */
export const feedCandidatePayloadSchema = z.strictObject({
  v: version,
  turn: turnNo,
  revision: revisionNo,
  /** The proposed version, `vX.Y.Z`; shown without the letter. */
  version: versionTagSchema,
  bump: z.enum(versionBumps),
  files: z.strictObject({ added: count999, modified: count999, deleted: count999 }),
  media: count999,
  /** Records of the site the release will change. */
  records: count999,
})
export type FeedCandidatePayload = z.infer<typeof feedCandidatePayloadSchema>

export const feedDecisionKinds = ['release'] as const
export type FeedDecisionKind = (typeof feedDecisionKinds)[number]

/** `feed.decision` v1 — the client confirmed a release of a revision under a version (Р25). */
export const feedDecisionPayloadSchema = z.strictObject({
  v: version,
  kind: z.enum(feedDecisionKinds),
  authorId: z.uuid(),
  revision: revisionNo,
  version: versionTagSchema,
})
export type FeedDecisionPayload = z.infer<typeof feedDecisionPayloadSchema>

export const feedReleaseOutcomes = releaseOutcomes
export type FeedReleaseOutcome = (typeof feedReleaseOutcomes)[number]
/** Why a release did not end `installed`, in the client's terms. */
export const feedReleaseReasons = [
  'conflict',
  'outdated',
  'not_started',
  'site_check',
  'technical',
  // R8b (17.10): refusals before `main` moved that the client can act on.
  'not_allowed',
  'checks_failed',
  'site_inactive',
  'client_variable',
  // R8c (17.10): the site failed its check before the deploy wrote anything.
  'site_broken_before',
  // «Операции БД и миграции» (18.10): refusals before anything was written.
  'plugin_outdated',
  'slug_taken',
  'values_unavailable',
  'created_id_in_code',
  'site_unreachable',
] as const
export type FeedReleaseReason = (typeof feedReleaseReasons)[number]

/** `feed.release` v1 — how a release ended, or that it was refused before it began. */
export const feedReleasePayloadSchema = z.strictObject({
  v: version,
  releaseId: z.uuid(),
  version: versionTagSchema,
  outcome: z.enum(feedReleaseOutcomes),
  /** null for `installed` and when there is nothing to add. */
  reason: z.enum(feedReleaseReasons).nullable(),
  credits: z.enum(feedCreditsStates).nullable(),
  /**
   * After a rollback (docs/plan/53, «Операции БД и миграции»): new records it left because
   * someone changed them after the release, and new tables or columns, which stay. Absent — none.
   */
  kept: z.strictObject({ records: count999, tables: count999 }).optional(),
})
export type FeedReleasePayload = z.infer<typeof feedReleasePayloadSchema>

/**
 * What came of an «Обновить» that left no new revision (a new one is a `feed.candidate`):
 * - `emptied` — the site has every change of the dialog already: nothing is left to release;
 * - `conflict` — the change does not carry onto the site as it is now: the same places changed;
 * - `current` — the dialog already stands on the site as it is now;
 * - `withdrawn` — the client wrote to the dialog before the update was made: it was not made;
 * - `failed` — the update could not be made;
 * - `rewind_failed` — `/undo` could not take the turn back: the chat stands as it did
 *   (docs/plan/61-chats-first.md, §5.14). A taken-back turn is a `feed.rewind`;
 * - `redo_failed` — `/redo` could not bring it back: the chat stands as it did. A turn brought
 *   back is a `feed.redo`.
 */
export const feedUpdateOutcomes = [
  'emptied',
  'conflict',
  'current',
  'withdrawn',
  'failed',
  'rewind_failed',
  'redo_failed',
] as const
export type FeedUpdateOutcome = (typeof feedUpdateOutcomes)[number]

/** `feed.update` v1 — an «Обновить» that recorded no revision, or an `/undo` or `/redo` that failed. */
export const feedUpdatePayloadSchema = z.strictObject({
  v: version,
  outcome: z.enum(feedUpdateOutcomes),
  /** Files of the dialog's change that `main` changed too (`conflict`); 0 otherwise. */
  conflicts: count999,
})
export type FeedUpdatePayload = z.infer<typeof feedUpdatePayloadSchema>

/** Why an undo did not end `installed`: a release's reasons, and the version it undoes is gone. */
export const feedUndoReasons = [...feedReleaseReasons, 'undo_outdated'] as const
export type FeedUndoReason = (typeof feedUndoReasons)[number]
/** The moments of an undo the dialog shows: the client's confirmation, then its outcome. */
export const feedUndoStages = ['confirmed', ...feedReleaseOutcomes] as const
export type FeedUndoStage = (typeof feedUndoStages)[number]

const undoNames = {
  v: version,
  /** The row of the undo (`site_releases`, kind `undo`). */
  undoId: z.uuid(),
  /** The release it undoes: a release of this dialog. */
  releaseId: z.uuid(),
  undoneVersion: versionTagSchema,
  /** The new version the undo comes out as. */
  version: versionTagSchema,
}
/** Objects the undo returns, and those it leaves because the site changed them since. */
const undoRecords = z.strictObject({ returned: count999, kept: count999 })

/**
 * `feed.undo` v1 — «Отменить выпуск»: the client confirmed it (`confirmed`), or how it ended.
 * `returnsTo` — the version the site goes back to; `records` — from the plan the client confirmed.
 */
export const feedUndoPayloadSchema = z.discriminatedUnion('stage', [
  z.strictObject({ ...undoNames, stage: z.literal('confirmed'), authorId: z.uuid() }),
  z.strictObject({
    ...undoNames,
    stage: z.enum(feedReleaseOutcomes),
    returnsTo: versionTagSchema,
    /** null for `installed` and `unknown`. */
    reason: z.enum(feedUndoReasons).nullable(),
    records: undoRecords,
  }),
])
export type FeedUndoPayload = z.infer<typeof feedUndoPayloadSchema>

/**
 * `feed.screenshot` v1 — a snapshot of the shown page of the task's browser, which the agent took
 * for the client (`web_screenshot`, owner's request of 26.10.2026). The image is in the inbox
 * bucket under the task (`browserTaskScreenshotKey`); the row names it by id and its number among
 * the task's snapshots, with its size in pixels. No address, no title: what the page showed is in
 * the image alone, which only the client sees (Б20).
 */
export const feedScreenshotPayloadSchema = z.strictObject({
  v: version,
  screenshotId: z.uuid(),
  number: z.number().int().min(1).max(browserScreenshotLimits.perTask),
  width: z.number().int().min(1).max(10_000),
  height: z.number().int().min(1).max(10_000),
})
export type FeedScreenshotPayload = z.infer<typeof feedScreenshotPayloadSchema>

/**
 * `feed.file` v1 — a file the agent left in its outbox for the client (docs/plan/66-chat-visuals.md,
 * В8–В10). The bytes are in the artifacts bucket under the task (`chatFileKey`); the row names
 * the file by id with the name it had in the outbox and its size. Core writes it after the turn.
 */
export const feedFilePayloadSchema = z.strictObject({
  v: version,
  fileId: z.uuid(),
  name: outboxFileNameSchema,
  sizeBytes: z.number().int().min(0).max(outboxLimits.fileBytes),
})
export type FeedFilePayload = z.infer<typeof feedFilePayloadSchema>

/**
 * How far the files of a turn reached the chat: `skipped` — some entries of the outbox were left
 * (a folder, a link, a name that cannot reach the client) and the others came, or some of them
 * did not come; `refused` — none came: the checks took them out (too many, one too large, a
 * secret in one) or the platform lost them (a command of the sandbox, the bucket). The cause is
 * not told, a found secret least of all, and the words of the row do not guess it.
 */
export const feedFileLeftReasons = ['skipped', 'refused'] as const
export type FeedFileLeftReason = (typeof feedFileLeftReasons)[number]

/**
 * `feed.file_left` v1 — the agent's message may speak of a file that never came: this row, after
 * the files that did, says so (docs/plan/66-chat-visuals.md, В8, «Имена файлов»). `count` is how
 * many entries were left, and 0 when the files were refused whole. Trusted, no text.
 */
export const feedFileLeftPayloadSchema = z.strictObject({
  v: version,
  reason: z.enum(feedFileLeftReasons),
  count: z.number().int().min(0).max(1_000_000),
})
export type FeedFileLeftPayload = z.infer<typeof feedFileLeftPayloadSchema>

/**
 * `feed.rewind` v1 — `/undo` took the last turn back: the conversation, and with `files` the
 * changes in the files too. `site` says what stays all the same, by the writes of the whole task:
 * a browser session belongs to the task, not to a turn. Trusted, no text.
 */
export const feedRewindPayloadSchema = z.strictObject({
  v: version,
  turn: turnNo,
  files: z.boolean(),
  site: z.enum(rewindSites),
})
export type FeedRewindPayload = z.infer<typeof feedRewindPayloadSchema>

/**
 * `feed.redo` v1 — `/redo` brought back the turn `/undo` took: `files` as the `feed.rewind` of that
 * turn said it. Rows are not rewritten, so this one cancels that one for whoever reads what the
 * chat waits for: the two together are as if neither were there. `open` — the turn came back with
 * nothing to release, where the chat had waited with a candidate: what it waited after can take no
 * words any more, so this row does (§5.14). Trusted, no text.
 */
export const feedRedoPayloadSchema = z.strictObject({
  v: version,
  turn: turnNo,
  files: z.boolean(),
  open: z.boolean(),
})
export type FeedRedoPayload = z.infer<typeof feedRedoPayloadSchema>

/** What came of the client's edit of a file: saved, or why not. */
export const feedEditOutcomes = [
  /** A commit of the chat's working copy and a revision of its changes. */
  'saved',
  /** The file changed in the working copy since the client opened it: nothing was written. */
  'conflict',
  /** The rules of the site do not let the file change (CI, a protected path, media). */
  'refused',
  /** Not saved: the chat ended, the edit waited too long, or the platform failed. */
  'failed',
] as const
export type FeedEditOutcome = (typeof feedEditOutcomes)[number]

/**
 * `feed.edit` v1 — the client saved a file of the chat's working copy in «Терминал» (owner's
 * request of 06.11.2026: «при сохранении файл должен сохраняться в агента, а потом по
 * возможности комититься в гит»). Written by core when the edit is applied or given up; `path` is
 * a path of the site's repository, `revision` the revision of the changes it made. Trusted.
 */
export const feedEditPayloadSchema = z.strictObject({
  v: version,
  editId: z.uuid(),
  /** A path of the repository: no control character, so it is never a line of its own. */
  path: z
    .string()
    .min(1)
    .max(1024)
    .regex(/^\P{Cc}+$/u),
  outcome: z.enum(feedEditOutcomes),
  revision: z.number().int().min(1).max(999_999).nullable(),
})
export type FeedEditPayload = z.infer<typeof feedEditPayloadSchema>

/** The writing schema of each type. */
export const feedPayloadSchemas = Object.freeze({
  'feed.request': feedRequestPayloadSchema,
  'feed.step': feedStepPayloadSchema,
  'feed.question': feedQuestionPayloadSchema,
  'feed.result': feedResultPayloadSchema,
  'feed.failure': feedFailurePayloadSchema,
  'feed.cancelled': feedCancelledPayloadSchema,
  'feed.candidate': feedCandidatePayloadSchema,
  'feed.decision': feedDecisionPayloadSchema,
  'feed.release': feedReleasePayloadSchema,
  'feed.update': feedUpdatePayloadSchema,
  'feed.undo': feedUndoPayloadSchema,
  'feed.screenshot': feedScreenshotPayloadSchema,
  'feed.rewind': feedRewindPayloadSchema,
  'feed.redo': feedRedoPayloadSchema,
  'feed.edit': feedEditPayloadSchema,
  'feed.file': feedFilePayloadSchema,
  'feed.file_left': feedFileLeftPayloadSchema,
  'feed.page': feedPagePayloadSchema,
  'feed.page_left': feedPageLeftPayloadSchema,
  'feed.page_change': feedPageChangePayloadSchema,
  'feed.doc': feedDocPayloadSchema,
  'feed.doc_touch': feedDocTouchPayloadSchema,
  'feed.doc_left': feedDocLeftPayloadSchema,
  'feed.artifact': feedArtifactPayloadSchema,
  'feed.artifact_left': feedArtifactLeftPayloadSchema,
  'feed.memory_change': feedMemoryChangePayloadSchema,
  'feed.memory_left': feedMemoryLeftPayloadSchema,
  'feed.repo_changes': feedRepoChangesPayloadSchema,
  'feed.repo_left': feedRepoLeftPayloadSchema,
  'feed.repo_proposal': feedRepoProposalPayloadSchema,
  'feed.repo_action': feedRepoActionPayloadSchema,
  'feed.schedule_change': feedScheduleChangePayloadSchema,
  'feed.schedule_left': feedScheduleLeftPayloadSchema,
  'feed.vk_proposal': feedVkProposalPayloadSchema,
  'feed.vk_action': feedVkActionPayloadSchema,
  'feed.mail_sent': feedMailSentPayloadSchema,
  'feed.mail_left': feedMailLeftPayloadSchema,
  'feed.appearance_change': feedAppearanceChangePayloadSchema,
  'feed.facts': feedFactsPayloadSchema,
}) satisfies Record<FeedEventType, z.ZodType>

const utf8Bytes = (value: string) => new TextEncoder().encode(value).byteLength
/** Size of a payload as it is stored: UTF-8 JSON. */
export const feedPayloadBytes = (payload: unknown): number => utf8Bytes(JSON.stringify(payload))

const row = <T extends FeedEventType, P extends z.ZodType>(type: T, payload: P) =>
  z.strictObject({ type: z.literal(type), payload })

/**
 * The row schema with a given size limit. With well-formed text the field limits already keep
 * a payload under 32 KiB, so the limit is a second line of defence; it is a parameter so that
 * a test can reach it.
 */
export const feedRowSchemaWithin = (maxBytes: number) =>
  z
    .discriminatedUnion('type', [
      row('feed.request', feedRequestPayloadSchema),
      row('feed.step', feedStepPayloadSchema),
      row('feed.question', feedQuestionPayloadSchema),
      row('feed.result', feedResultPayloadSchema),
      row('feed.failure', feedFailurePayloadSchema),
      row('feed.cancelled', feedCancelledPayloadSchema),
      row('feed.candidate', feedCandidatePayloadSchema),
      row('feed.decision', feedDecisionPayloadSchema),
      row('feed.release', feedReleasePayloadSchema),
      row('feed.update', feedUpdatePayloadSchema),
      row('feed.undo', feedUndoPayloadSchema),
      row('feed.screenshot', feedScreenshotPayloadSchema),
      row('feed.rewind', feedRewindPayloadSchema),
      row('feed.redo', feedRedoPayloadSchema),
      row('feed.edit', feedEditPayloadSchema),
      row('feed.file', feedFilePayloadSchema),
      row('feed.file_left', feedFileLeftPayloadSchema),
      row('feed.page', feedPagePayloadSchema),
      row('feed.page_left', feedPageLeftPayloadSchema),
      row('feed.page_change', feedPageChangePayloadSchema),
      row('feed.doc', feedDocPayloadSchema),
      row('feed.doc_touch', feedDocTouchPayloadSchema),
      row('feed.doc_left', feedDocLeftPayloadSchema),
      row('feed.artifact', feedArtifactPayloadSchema),
      row('feed.artifact_left', feedArtifactLeftPayloadSchema),
      row('feed.memory_change', feedMemoryChangePayloadSchema),
      row('feed.memory_left', feedMemoryLeftPayloadSchema),
      row('feed.repo_changes', feedRepoChangesPayloadSchema),
      row('feed.repo_left', feedRepoLeftPayloadSchema),
      row('feed.repo_proposal', feedRepoProposalPayloadSchema),
      row('feed.repo_action', feedRepoActionPayloadSchema),
      row('feed.schedule_change', feedScheduleChangePayloadSchema),
      row('feed.schedule_left', feedScheduleLeftPayloadSchema),
      row('feed.vk_proposal', feedVkProposalPayloadSchema),
      row('feed.vk_action', feedVkActionPayloadSchema),
      row('feed.mail_sent', feedMailSentPayloadSchema),
      row('feed.mail_left', feedMailLeftPayloadSchema),
      row('feed.appearance_change', feedAppearanceChangePayloadSchema),
      row('feed.facts', feedFactsPayloadSchema),
    ])
    .superRefine((value, ctx) => {
      if (feedPayloadBytes(value.payload) > maxBytes)
        ctx.addIssue({ code: 'custom', message: 'feed payload is too large' })
    })

/** A row on its way into `task_events`: the type, its strict payload and the size limit. */
export const feedRowSchema = feedRowSchemaWithin(limits.payloadBytes)
export type FeedRow = z.infer<typeof feedRowSchema>

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

/** A string enum read tolerantly: a value this code does not know becomes `fallback`. */
const known = <T extends string, F>(values: readonly T[], fallback: F) =>
  z.string().transform((value): T | F => values.find((item) => item === value) ?? fallback)

// The agent's words pass feedText() again on the way out: a marker never reaches the screen,
// whoever wrote the row. A text with nothing to read makes the row unreadable, not an empty card.
const shownText = (max: number) =>
  z.string().max(max).transform(feedText).pipe(z.string().refine(hasVisibleText))

const readCredits = z.union([z.null(), known(feedCreditsStates, null)])
const readEndedSite = known(endedSites, 'check' as const)

// An object is a fact next to the row's own: what cannot be read of it is left out, never the
// row. A kind or a state added later reads as null, a broken title as none, a broken address as
// absent; an object without a kind or a state at all is dropped, and so is the list past its
// limit.
const readObject = z.object({
  kind: known(feedObjectKinds, null),
  title: shownText(limits.objectTitle).nullable().catch(null),
  status: known(feedObjectStatuses, null),
  url: objectUrl.optional().catch(undefined),
  editUrl: objectUrl.optional().catch(undefined),
})
export type FeedObjectRead = z.infer<typeof readObject>
const readObjects = z
  .array(z.unknown())
  .transform((items) =>
    items.slice(0, limits.objects).flatMap((item) => {
      const read = readObject.safeParse(item)
      return read.success ? [read.data] : []
    }),
  )
  .optional()
  .catch(undefined)

const readRequest = {
  first: z.object({
    kind: z.literal('first'),
    text: z.string().min(1).max(limits.requestText),
    authorId: z.uuid(),
    requestId: z.uuid(),
    attachments,
  }),
  answer: z.object({
    kind: z.literal('answer'),
    text: z.string().min(1).max(limits.requestText),
    authorId: z.uuid(),
    requestId: z.uuid(),
    answersEventId: feedEventIdSchema,
    attachments,
  }),
  retry: z.object({
    kind: z.literal('retry'),
    authorId: z.uuid(),
    requestId: z.uuid(),
    failureEventId: feedEventIdSchema.optional(),
  }),
  revision: z.object({
    kind: z.literal('revision'),
    text: z.string().min(1).max(limits.requestText),
    authorId: z.uuid(),
    requestId: z.uuid(),
    candidateRevision: revisionNo,
    attachments,
  }),
  // A command added later reads as a press without a name: the row is kept, the text is general.
  command: z.object({
    kind: z.literal('command'),
    authorId: z.uuid(),
    requestId: z.uuid(),
    command: known(feedCommandIds, null),
  }),
  continue: z.object({
    kind: z.literal('continue'),
    authorId: z.uuid(),
    requestId: z.uuid(),
    questionEventId: feedEventIdSchema,
  }),
  resume: z.object({
    kind: z.literal('resume'),
    authorId: z.uuid(),
    requestId: z.uuid(),
  }),
  // As `command`: a command added later reads as a press without a name.
  agent_command: z.object({
    kind: z.literal('agent_command'),
    authorId: z.uuid(),
    requestId: z.uuid(),
    command: known(feedAgentCommandIds, null),
  }),
  queued: z.object({
    kind: z.literal('queued'),
    text: z.string().min(1).max(limits.requestText),
    authorId: z.uuid(),
    requestId: z.uuid(),
    attachments,
  }),
  interrupt: z.object({
    kind: z.literal('interrupt'),
    authorId: z.uuid(),
    requestId: z.uuid(),
  }),
} satisfies Record<FeedRequestKind, z.ZodType>
// A kind added later: the text is shown when there is one.
const readOtherRequest = z.object({
  text: z.string().min(1).max(limits.requestText).optional().catch(undefined),
  authorId: z.uuid().optional().catch(undefined),
})

const readStep = z.object({
  turn: turnNo,
  attempt: z.number().int().min(1),
  step: known(feedSteps, null),
})

const readAgentQuestion = z.object({
  kind: z.literal('agent'),
  turn: turnNo,
  intro: shownText(limits.intro),
  questions: z
    .array(
      z.object({
        text: shownText(limits.question),
        options: z.array(shownText(limits.questionOption)).max(limits.questionOptions),
      }),
    )
    .min(1)
    .max(limits.questions),
})
const readCeilingQuestion = z.object({
  kind: z.literal('ceiling'),
  turn: turnNo,
  // No fallback: a question needs an action, an unknown reason is shown as a newer row.
  reason: z.enum(feedCeilingReasons),
  spent: count,
  held: count,
  left: count,
})
const readBrowserQuestion = z.object({
  kind: z.literal('browser'),
  turn: turnNo,
  // No fallback: a question needs an action, an unknown reason is shown as a newer row.
  reason: z.enum(feedBrowserReasons),
  // The text of the question comes from the catalogue by the reason: the agent's words only add
  // to it, so words that cannot be shown are left out, not the question.
  message: shownText(limits.message).optional().catch(undefined),
})

const readResult = z.object({
  turn: turnNo,
  message: shownText(limits.message),
  site: known(resultSites, 'check' as const),
  /** null — the screen is drawn by the status of the task. */
  next: known(feedResultNexts, null),
  filesChanged: z.number().int().min(0).max(limits.filesChanged).nullable(),
  changeType: known(changeTypes, null),
  needsApproval: z.boolean(),
  risk: known(risks, null),
  objects: readObjects,
})

const readFailure = z.object({
  turn: turnNo.nullable(),
  code: known(feedFailureCodes, FEED_FAILURE_FALLBACK),
  site: readEndedSite,
  credits: readCredits,
  // Absent, or a value this code does not know: read as `failed` — nothing is promised about
  // the candidate.
  next: z.enum(feedFailureNexts).optional().catch(undefined),
  objects: readObjects,
  // A window this code cannot read: the row keeps its general words (plan 71).
  window: z
    .object({ kind: z.enum(['5h', 'week']), resetsAt: z.iso.datetime() })
    .optional()
    .catch(undefined),
})

const readCandidate = z.object({
  turn: turnNo,
  revision: revisionNo,
  version: versionTagSchema,
  /** null — a kind of number this code does not know: the text names the version alone. */
  bump: known(versionBumps, null),
  files: z.object({ added: count999, modified: count999, deleted: count999 }),
  media: count999,
  records: count999,
})

const readDecision = z.object({
  kind: z.enum(feedDecisionKinds),
  authorId: z.uuid(),
  revision: revisionNo,
  version: versionTagSchema,
})

const readRelease = z.object({
  releaseId: z.uuid(),
  version: versionTagSchema,
  // No fallback: an outcome decides what the client is told about the site.
  outcome: z.enum(feedReleaseOutcomes),
  reason: z.union([z.null(), known(feedReleaseReasons, null)]),
  credits: readCredits,
  kept: z.object({ records: count999, tables: count999 }).optional().catch(undefined),
})

const readUpdate = z.object({
  // No fallback: an outcome decides what the client is told about the dialog.
  outcome: z.enum(feedUpdateOutcomes),
  conflicts: count999,
})

const readUndoNames = {
  undoId: z.uuid(),
  releaseId: z.uuid(),
  undoneVersion: versionTagSchema,
  version: versionTagSchema,
}
const readUndoConfirmed = z.object({
  ...readUndoNames,
  stage: z.literal('confirmed'),
  authorId: z.uuid(),
})
const readUndoOutcome = z.object({
  ...readUndoNames,
  // No fallback: an outcome decides what the client is told about the site.
  stage: z.enum(feedReleaseOutcomes),
  returnsTo: versionTagSchema,
  reason: z.union([z.null(), known(feedUndoReasons, null)]),
  records: z.object({ returned: count999, kept: count999 }),
})

const readScreenshot = z.object({
  screenshotId: z.uuid(),
  number: z.number().int().min(1),
  width: z.number().int().min(1),
  height: z.number().int().min(1),
})

const readRewind = z.object({
  turn: turnNo,
  files: z.boolean(),
  // A value this code does not know: the client is asked to check the site, as a failure does.
  site: known(rewindSites, 'check' as const),
})

const readRedo = z.object({ turn: turnNo, files: z.boolean(), open: z.boolean() })

const readEdit = z.object({
  editId: z.uuid(),
  path: z.string().min(1).max(1024),
  // An outcome this code does not know reads as not saved.
  outcome: known(feedEditOutcomes, 'failed' as const),
  revision: z.number().int().min(1).nullable(),
})

const readFile = z.object({
  fileId: z.uuid(),
  name: z.string().min(1).max(outboxLimits.nameChars),
  sizeBytes: z.number().int().min(0),
})

const readFileLeft = z.object({
  // A reason this code does not know says the less: some of the files did not come.
  reason: known(feedFileLeftReasons, 'skipped' as const),
  count: z.number().int().min(0),
})

const readPage = z.object({
  pageId: z.uuid(),
  slug: pageSlugSchema,
  title: z.string().min(1).max(500),
  version: z.number().int().min(1),
  // A kind this code does not know is shown as a page.
  kind: known(pageKinds, 'html' as const),
  path: z.unknown().optional(),
  warnings: z.unknown().optional(),
})

/**
 * The path of a page and the warnings of its links as a row may carry them (Дер15, Дер20): only
 * what the writing schemas take is read — a row before sites has no path, the home page.
 */
function pageExtras(data: { path?: unknown; warnings?: unknown }) {
  const path = pagePathSchema.safeParse(data.path)
  const warnings = z.array(pageLinkWarningSchema).max(20).safeParse(data.warnings)
  return {
    ...(path.success ? { path: path.data } : {}),
    ...(warnings.success && warnings.data.length > 0 ? { warnings: warnings.data } : {}),
  }
}

const readPageChange = z.object({
  pageId: z.uuid(),
  title: z.string().min(1).max(500),
  // A change this code does not know says the less: the page changed.
  change: known(pageChanges, 'updated' as const),
  pages: z.number().int().min(1),
})

const readPageLeft = z.object({
  pageId: z.uuid(),
  // A reason this code does not know says the less: the page did not come.
  reason: known(pageLeftReasons, 'failed' as const),
  // An object this code does not know is told as a change: nothing of it was done.
  of: z
    .unknown()
    .optional()
    .transform((of) =>
      of === undefined ? undefined : of === 'file' ? ('file' as const) : ('change' as const),
    ),
})

const readArtifact = z.object({
  artifactId: z.uuid(),
  kind: z.string().max(24),
  created: z.boolean(),
})
const readArtifactLeft = z.object({
  artifactId: z.uuid(),
  blocks: z.number().int().min(1),
  reason: known(['refused'] as const, 'refused' as const),
})
const readDoc = z.object({ docId: z.uuid() })
const readDocTouch = z.object({ docId: z.uuid(), revision: z.number().int().min(1) })
const readDocLeft = z.object({
  docId: z.uuid(),
  sections: z.number().int().min(1),
  // The one reason there is; a newer one reads as it.
  reason: known(['refused'] as const, 'refused' as const),
})

// A note of memory (ПР18): an action this code does not know says the less — a proposal, which
// does nothing until the client saves it; a reason it does not know, that the platform lost it.
const readMemoryChange = z.object({
  action: known(memoryChangeActions, 'proposed' as const),
  entryId: z.uuid(),
  kind: known(memoryKinds, 'fact' as const),
  text: shownText(400),
})
const readMemoryLeft = z.object({
  action: known(memoryChangeKinds, 'save' as const),
  reason: known(memoryLeftReasons, 'failed' as const),
})

// The changes of a turn in the chat's branch (ПР26): the card shows the branch, the counts and up
// to ten files; a file that cannot be read is left out, a broken count makes the row unreadable.
const readRepoFile = z.object({
  path: shownText(4096),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
})
const readRepoChanges = z.object({
  branch: shownText(255),
  baseSha: z.string().regex(/^[0-9a-f]{40}$/),
  headSha: z.string().regex(/^[0-9a-f]{40}$/),
  diffSha256: z.string().regex(/^[0-9a-f]{64}$/),
  files: z.number().int().nonnegative(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  list: z
    .array(z.unknown())
    .max(50)
    .transform((rows) =>
      rows.flatMap((row) => {
        const file = readRepoFile.safeParse(row)
        return file.success ? [file.data] : []
      }),
    ),
  ciTouched: z.boolean(),
  pushed: z.boolean(),
  mergeRequest: z
    .object({ number: z.number().int().positive(), url: z.url({ protocol: /^https$/ }).max(500) })
    .nullable()
    .catch(null),
})
// A reason this code does not know reads as the plain «не сохранены — попробуйте ещё раз».
const readRepoLeft = z.object({
  reason: known(repoLeftReasons, 'failed' as const),
  paths: z.array(shownText(4096)).max(50).optional(),
})
// The agent's proposal of a merge request (ПР14): the card shows its title and description.
const readRepoProposal = z.object({
  reservedId: z.uuid(),
  title: shownText(120),
  description: z.string().max(4000).catch(''),
  draft: z.boolean().catch(false),
})
// What a button did (ПР13): a kind or a state this code does not know is not shown as done.
const readRepoAction = z.object({
  actionId: z.uuid(),
  kind: z.enum(repoActionKinds),
  state: known(repoActionStates, 'failed' as const),
  number: z.number().int().positive().optional().catch(undefined),
  url: z
    .url({ protocol: /^https$/ })
    .max(500)
    .optional()
    .catch(undefined),
  error: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]{0,63}$/)
    .optional()
    .catch(undefined),
})

/**
 * The schedules of a row as stored: a kind this code does not know makes them null — the card
 * says the schedule without its words — never the row unreadable.
 */
const readTriggers = z.unknown().transform((triggers): ScheduleTrigger[] | null => {
  const parsed = scheduleTriggerListSchema.safeParse(triggers)
  return parsed.success ? parsed.data : null
})

const readScheduleChange = z.object({
  // An action this code does not know says the less: the task changed.
  action: known(scheduleChangeActions, 'updated' as const),
  scheduleId: z.uuid(),
  name: z.string().min(1).max(500),
  instructions: z.string().min(1).max(limits.requestText),
  triggers: readTriggers,
  // A zone this engine does not know is shown as Moscow: a text never fails on it.
  timezone: z
    .string()
    .max(64)
    .transform((timezone) =>
      canonicalTimezone(timezone) === null ? DEFAULT_SCHEDULE_TIMEZONE : timezone,
    ),
  nextRunAt: z.iso.datetime({ offset: true }).nullable(),
  effort: known(reasoningEfforts, 'high' as const),
  notify: z.boolean(),
})

const readScheduleLeft = z.object({
  // An action this code does not know is told as a change of the task.
  action: known(scheduleLeftActions, 'update' as const),
  name: z.string().min(1).max(500).nullable(),
  // A reason this code does not know says the less: the answer broke off.
  reason: known(scheduleLeftReasons, 'failed' as const),
})

// The card of a VK proposal (docs/plan/99-vk-community.md, §3.3): its text and where it goes.
const readVkProposal = z.object({
  kind: z.enum(vkActionKinds),
  reservedId: z.uuid(),
  communityId: z.uuid(),
  community: shownText(200),
  text: z.string().min(1).max(vkLimits.postChars),
  publishAt: z.iso.datetime({ offset: true }).nullable().optional().catch(null),
  postId: z.number().int().positive().optional().catch(undefined),
  commentId: z.number().int().positive().optional().catch(undefined),
  commentUrl: z
    .url({ protocol: /^https$/ })
    .max(500)
    .optional()
    .catch(undefined),
})
// What the button did: a state this code does not know is not shown as done.
const readVkAction = z.object({
  actionId: z.uuid(),
  reservedId: z.uuid(),
  kind: z.enum(vkActionKinds),
  state: known(vkActionStates, 'failed' as const),
  url: z
    .url({ protocol: /^https$/ })
    .max(500)
    .optional()
    .catch(undefined),
  publishAt: z.iso.datetime({ offset: true }).optional().catch(undefined),
  error: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]{0,39}$/)
    .optional()
    .catch(undefined),
})

// An email the agent sent to the chat author (docs/plan/107-agent-mail.md, Пч5).
const readMailSent = z.object({
  reservedId: z.uuid(),
  subject: shownText(agentMailLimits.subjectChars),
  preview: shownText(agentMailLimits.previewChars),
})
// An email the end of a pass did not send: an unknown reason becomes `failed`.
const readMailLeft = z.object({
  reason: known(mailLeftReasons, 'failed' as const),
})
// A change of the cabinet's look (plan 109, §C.4): an outcome this code does not know says the
// less — left; an area, a ready look or a kind it does not know is left out of the words.
const knownOrNull = <T extends string>(values: readonly T[]) =>
  z.unknown().transform((value): T | null => values.find((item) => item === value) ?? null)
const readAppearanceChange = z
  .object({
    changeId: z.uuid(),
    outcome: known(appearanceChangeOutcomes, 'left' as const),
    // A reason this code does not know is left out: a card left without one says the answer broke off.
    reason: z
      .unknown()
      .optional()
      .transform((value) => appearanceChangeReasons.find((item) => item === value)),
    areas: z
      .array(z.unknown())
      .max(20)
      .transform((areas) =>
        areas.flatMap((area) => appearanceAreas.filter((item) => item === area)),
      ),
    preset: knownOrNull(appearancePresetIds),
    scheme: knownOrNull(appearanceSchemes),
    background: z
      .object({
        kind: z.enum(backgroundKinds),
        preset: z.enum(motionPresetIds).optional().catch(undefined),
        pattern: z.enum(patternIds).optional().catch(undefined),
      })
      .nullable()
      .catch(null),
    swatches: z
      .object({
        light: z.array(z.string().regex(HEX)).length(4),
        dark: z.array(z.string().regex(HEX)).length(4),
      })
      .nullable()
      .catch(null),
    adjusted: z.number().int().min(0).max(64).catch(0),
  })
  .transform(({ reason, ...rest }) => (reason === undefined ? rest : { ...rest, reason }))

const readCancelled = z.object({
  turn: turnNo.nullable(),
  /** null — a way of cancelling added later: the plate is shown without a reason. */
  by: known(feedCancelledBys, null),
  authorId: z.uuid().optional(),
  site: readEndedSite,
  credits: readCredits,
  objects: readObjects,
})

/**
 * A row as the customer's screen gets it: the fields of its schema without `v`.
 *
 * - `newer` — a `feed.*` type, a version, a question kind or a ceiling reason this code does
 *   not know yet: «Здесь появилось новое сообщение. Обновите страницу, чтобы его увидеть.»
 * - `unreadable` — a row of a known version that does not match its schema: «Не удалось
 *   показать это сообщение. Напишите нам, если оно важно.»
 * - `skipped` — a stage this code does not know. The only row a reader may leave out.
 */
export type FeedEvent =
  | ({ type: 'feed.request' } & (
      | z.infer<typeof readRequest.first>
      | z.infer<typeof readRequest.answer>
      | z.infer<typeof readRequest.retry>
      | z.infer<typeof readRequest.revision>
      | z.infer<typeof readRequest.command>
      | z.infer<typeof readRequest.continue>
      | z.infer<typeof readRequest.resume>
      | z.infer<typeof readRequest.agent_command>
      | z.infer<typeof readRequest.queued>
      | z.infer<typeof readRequest.interrupt>
      | ({ kind: 'other' } & z.infer<typeof readOtherRequest>)
    ))
  | { type: 'feed.step'; turn: number; attempt: number; step: FeedStep }
  | ({ type: 'feed.question' } & (
      | z.infer<typeof readAgentQuestion>
      | z.infer<typeof readCeilingQuestion>
      | z.infer<typeof readBrowserQuestion>
    ))
  | ({ type: 'feed.result' } & z.infer<typeof readResult>)
  | ({ type: 'feed.failure' } & z.infer<typeof readFailure>)
  | ({ type: 'feed.cancelled' } & z.infer<typeof readCancelled>)
  | ({ type: 'feed.candidate' } & z.infer<typeof readCandidate>)
  | ({ type: 'feed.decision' } & z.infer<typeof readDecision>)
  | ({ type: 'feed.release' } & z.infer<typeof readRelease>)
  | ({ type: 'feed.update' } & z.infer<typeof readUpdate>)
  | ({ type: 'feed.undo' } & (z.infer<typeof readUndoConfirmed> | z.infer<typeof readUndoOutcome>))
  | ({ type: 'feed.screenshot' } & z.infer<typeof readScreenshot>)
  | ({ type: 'feed.rewind' } & z.infer<typeof readRewind>)
  | ({ type: 'feed.redo' } & z.infer<typeof readRedo>)
  | ({ type: 'feed.edit' } & z.infer<typeof readEdit>)
  | ({ type: 'feed.file' } & z.infer<typeof readFile>)
  | ({ type: 'feed.file_left' } & z.infer<typeof readFileLeft>)
  | ({ type: 'feed.page' } & Omit<z.infer<typeof readPage>, 'path' | 'warnings'> & {
        path?: string
        warnings?: { href: string; problem: 'missing' | 'relative' }[]
      })
  | ({ type: 'feed.page_left' } & z.infer<typeof readPageLeft>)
  | ({ type: 'feed.page_change' } & z.infer<typeof readPageChange>)
  | ({ type: 'feed.doc' } & z.infer<typeof readDoc>)
  | ({ type: 'feed.doc_touch' } & z.infer<typeof readDocTouch>)
  | ({ type: 'feed.doc_left' } & z.infer<typeof readDocLeft>)
  | ({ type: 'feed.artifact' } & z.infer<typeof readArtifact>)
  | ({ type: 'feed.artifact_left' } & z.infer<typeof readArtifactLeft>)
  | ({ type: 'feed.memory_change' } & z.infer<typeof readMemoryChange>)
  | ({ type: 'feed.memory_left' } & z.infer<typeof readMemoryLeft>)
  | ({ type: 'feed.repo_changes' } & z.infer<typeof readRepoChanges>)
  | ({ type: 'feed.repo_left' } & z.infer<typeof readRepoLeft>)
  | ({ type: 'feed.repo_proposal' } & z.infer<typeof readRepoProposal>)
  | ({ type: 'feed.repo_action' } & z.infer<typeof readRepoAction>)
  | ({ type: 'feed.schedule_change' } & z.infer<typeof readScheduleChange>)
  | ({ type: 'feed.schedule_left' } & z.infer<typeof readScheduleLeft>)
  | ({ type: 'feed.vk_proposal' } & z.infer<typeof readVkProposal>)
  | ({ type: 'feed.vk_action' } & z.infer<typeof readVkAction>)
  | ({ type: 'feed.mail_sent' } & z.infer<typeof readMailSent>)
  | ({ type: 'feed.mail_left' } & z.infer<typeof readMailLeft>)
  | ({ type: 'feed.appearance_change' } & z.infer<typeof readAppearanceChange>)
  | ({ type: 'feed.facts' } & z.infer<typeof readFeedFacts>)
  | { type: 'newer' }
  | { type: 'unreadable' }
  | { type: 'skipped' }
export type FeedEventKind = FeedEvent['type']

/** A row of a `task.feed` answer: ids are strings (bigint), `at` is an ISO time. */
export type FeedItem = FeedEvent & { id: string; at: string }

const NEWER: FeedEvent = Object.freeze({ type: 'newer' })
const UNREADABLE: FeedEvent = Object.freeze({ type: 'unreadable' })
const SKIPPED: FeedEvent = Object.freeze({ type: 'skipped' })

type Payload = Record<string, unknown>
type Reader = (payload: Payload) => FeedEvent

const includes = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (values as readonly string[]).includes(value)

function readWith<T extends object>(
  schema: z.ZodType<T>,
  payload: Payload,
  build: (data: T) => FeedEvent,
): FeedEvent {
  const parsed = schema.safeParse(payload)
  return parsed.success ? build(parsed.data) : UNREADABLE
}

/** Readers by type and version; a version stays here while its rows live. */
const readers: Record<FeedEventType, Record<number, Reader>> = {
  'feed.request': {
    1: (payload) => {
      if (typeof payload.kind !== 'string') return UNREADABLE
      if (!includes(feedRequestKinds, payload.kind))
        return readWith(readOtherRequest, payload, (data) => ({
          type: 'feed.request',
          kind: 'other',
          ...data,
        }))
      const schema: z.ZodType<z.infer<(typeof readRequest)[FeedRequestKind]>> =
        readRequest[payload.kind]
      return readWith(schema, payload, (data) => ({ type: 'feed.request', ...data }))
    },
  },
  'feed.step': {
    1: (payload) =>
      readWith(readStep, payload, ({ step, ...data }) =>
        step === null ? SKIPPED : { type: 'feed.step', ...data, step },
      ),
  },
  'feed.question': {
    1: (payload) => {
      if (typeof payload.kind !== 'string') return UNREADABLE
      if (!includes(feedQuestionKinds, payload.kind)) return NEWER
      if (payload.kind === 'agent')
        return readWith(readAgentQuestion, payload, (data) => ({ type: 'feed.question', ...data }))
      if (payload.kind === 'browser') {
        if (typeof payload.reason === 'string' && !includes(feedBrowserReasons, payload.reason))
          return NEWER
        return readWith(readBrowserQuestion, payload, (data) => ({
          type: 'feed.question',
          ...data,
        }))
      }
      if (typeof payload.reason === 'string' && !includes(feedCeilingReasons, payload.reason))
        return NEWER
      return readWith(readCeilingQuestion, payload, (data) => ({ type: 'feed.question', ...data }))
    },
  },
  'feed.result': {
    1: (payload) => readWith(readResult, payload, (data) => ({ type: 'feed.result', ...data })),
  },
  'feed.failure': {
    1: (payload) => readWith(readFailure, payload, (data) => ({ type: 'feed.failure', ...data })),
  },
  'feed.cancelled': {
    1: (payload) =>
      readWith(readCancelled, payload, (data) => ({ type: 'feed.cancelled', ...data })),
  },
  'feed.candidate': {
    1: (payload) =>
      readWith(readCandidate, payload, (data) => ({ type: 'feed.candidate', ...data })),
  },
  'feed.decision': {
    1: (payload) => {
      // A decision this code does not know may be a consent: shown as a newer row.
      if (typeof payload.kind === 'string' && !includes(feedDecisionKinds, payload.kind))
        return NEWER
      return readWith(readDecision, payload, (data) => ({ type: 'feed.decision', ...data }))
    },
  },
  'feed.release': {
    1: (payload) => {
      if (typeof payload.outcome === 'string' && !includes(feedReleaseOutcomes, payload.outcome))
        return NEWER
      return readWith(readRelease, payload, (data) => ({ type: 'feed.release', ...data }))
    },
  },
  'feed.update': {
    1: (payload) => {
      if (typeof payload.outcome === 'string' && !includes(feedUpdateOutcomes, payload.outcome))
        return NEWER
      return readWith(readUpdate, payload, (data) => ({ type: 'feed.update', ...data }))
    },
  },
  'feed.undo': {
    1: (payload) => {
      if (payload.stage === 'confirmed')
        return readWith(readUndoConfirmed, payload, (data) => ({ type: 'feed.undo', ...data }))
      if (typeof payload.stage === 'string' && !includes(feedReleaseOutcomes, payload.stage))
        return NEWER
      return readWith(readUndoOutcome, payload, (data) => ({ type: 'feed.undo', ...data }))
    },
  },
  'feed.screenshot': {
    1: (payload) =>
      readWith(readScreenshot, payload, (data) => ({ type: 'feed.screenshot', ...data })),
  },
  'feed.rewind': {
    1: (payload) => readWith(readRewind, payload, (data) => ({ type: 'feed.rewind', ...data })),
  },
  'feed.redo': {
    1: (payload) => readWith(readRedo, payload, (data) => ({ type: 'feed.redo', ...data })),
  },
  'feed.edit': {
    1: (payload) => readWith(readEdit, payload, (data) => ({ type: 'feed.edit', ...data })),
  },
  'feed.file': {
    1: (payload) => readWith(readFile, payload, (data) => ({ type: 'feed.file', ...data })),
  },
  'feed.file_left': {
    1: (payload) =>
      readWith(readFileLeft, payload, (data) => ({ type: 'feed.file_left', ...data })),
  },
  'feed.page': {
    1: (payload) =>
      readWith(readPage, payload, ({ path, warnings, ...data }) => ({
        type: 'feed.page',
        ...data,
        ...pageExtras({ path, warnings }),
      })),
  },
  'feed.page_left': {
    1: (payload) =>
      readWith(readPageLeft, payload, (data) => ({ type: 'feed.page_left', ...data })),
  },
  'feed.page_change': {
    1: (payload) =>
      readWith(readPageChange, payload, (data) => ({ type: 'feed.page_change', ...data })),
  },
  'feed.doc': {
    1: (payload) => readWith(readDoc, payload, (data) => ({ type: 'feed.doc', ...data })),
  },
  'feed.doc_touch': {
    1: (payload) =>
      readWith(readDocTouch, payload, (data) => ({ type: 'feed.doc_touch', ...data })),
  },
  'feed.doc_left': {
    1: (payload) => readWith(readDocLeft, payload, (data) => ({ type: 'feed.doc_left', ...data })),
  },
  'feed.artifact': {
    1: (payload) => readWith(readArtifact, payload, (data) => ({ type: 'feed.artifact', ...data })),
  },
  'feed.artifact_left': {
    1: (payload) =>
      readWith(readArtifactLeft, payload, (data) => ({ type: 'feed.artifact_left', ...data })),
  },
  'feed.memory_change': {
    1: (payload) =>
      readWith(readMemoryChange, payload, (data) => ({ type: 'feed.memory_change', ...data })),
  },
  'feed.memory_left': {
    1: (payload) =>
      readWith(readMemoryLeft, payload, (data) => ({ type: 'feed.memory_left', ...data })),
  },
  'feed.repo_changes': {
    1: (payload) =>
      readWith(readRepoChanges, payload, (data) => ({ type: 'feed.repo_changes', ...data })),
  },
  'feed.repo_left': {
    1: (payload) =>
      readWith(readRepoLeft, payload, (data) => ({ type: 'feed.repo_left', ...data })),
  },
  'feed.repo_proposal': {
    1: (payload) =>
      readWith(readRepoProposal, payload, (data) => ({ type: 'feed.repo_proposal', ...data })),
  },
  'feed.repo_action': {
    1: (payload) =>
      readWith(readRepoAction, payload, (data) => ({ type: 'feed.repo_action', ...data })),
  },
  'feed.schedule_change': {
    1: (payload) =>
      readWith(readScheduleChange, payload, (data) => ({ type: 'feed.schedule_change', ...data })),
  },
  'feed.schedule_left': {
    1: (payload) =>
      readWith(readScheduleLeft, payload, (data) => ({ type: 'feed.schedule_left', ...data })),
  },
  'feed.vk_proposal': {
    1: (payload) =>
      readWith(readVkProposal, payload, (data) => ({ type: 'feed.vk_proposal', ...data })),
  },
  'feed.vk_action': {
    1: (payload) =>
      readWith(readVkAction, payload, (data) => ({ type: 'feed.vk_action', ...data })),
  },
  'feed.mail_sent': {
    1: (payload) =>
      readWith(readMailSent, payload, (data) => ({ type: 'feed.mail_sent', ...data })),
  },
  'feed.mail_left': {
    1: (payload) =>
      readWith(readMailLeft, payload, (data) => ({ type: 'feed.mail_left', ...data })),
  },
  'feed.appearance_change': {
    1: (payload) =>
      readWith(readAppearanceChange, payload, (data) => ({
        type: 'feed.appearance_change',
        ...data,
      })),
  },
  'feed.facts': {
    1: (payload) => readWith(readFeedFacts, payload, (data) => ({ type: 'feed.facts', ...data })),
  },
}

export const isFeedEventType = (type: string): type is FeedEventType =>
  includes(feedEventTypes, type)

/**
 * The one way to read a stored row. Never throws and leaves out nothing silently except an
 * unknown stage (`skipped`): a hidden row could be a failure, a question or a consent card.
 */
export function readFeedRow(type: string, payload: unknown): FeedEvent {
  try {
    if (!isFeedEventType(type)) {
      // Design reading: only `feed.*` rows are visible to a customer, so any other type here
      // is a broken row, not a newer one.
      return type.startsWith(FEED_TYPE_PREFIX) ? NEWER : UNREADABLE
    }
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return UNREADABLE
    const fields = payload as Payload
    const v = fields.v
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) return UNREADABLE
    const reader = Object.hasOwn(readers[type], v) ? readers[type][v] : undefined
    return reader ? reader(fields) : NEWER
  } catch {
    return UNREADABLE
  }
}

// ---------------------------------------------------------------------------------------------
// The head of a task, returned with its feed
// ---------------------------------------------------------------------------------------------

export const taskWaitingReasons = ['agents', 'site'] as const
export type TaskWaitingReason = (typeof taskWaitingReasons)[number]

/**
 * The state of the task read in the same snapshot as its rows. A status change is not a feed
 * row: the truth is `tasks.status`, the transient screens are drawn from this head.
 */
export const feedTaskHeadSchema = z.strictObject({
  id: z.uuid(),
  // Design reading: `tasks.title` is a nullable column, set once from the first request.
  title: z.string().max(limits.title).nullable(),
  status: z.enum(taskStatuses),
  attempt: z.number().int().min(1),
  turnNo: z.number().int().min(0).max(limits.turn),
  /** Why the task waits in the queue; meaningful only in `queued`. */
  waiting: z.enum(taskWaitingReasons).nullable(),
  /** The site is held for the operator by this task. */
  held: z.boolean(),
  /** Whether «Попробовать ещё» is shown — the server decides. */
  canRetry: z.boolean(),
  /** When the last `feed.request` was written. */
  workingSince: z.iso.datetime().nullable(),
  /** When the `work` stage of the current turn was written. */
  runningSince: z.iso.datetime().nullable(),
  /**
   * What the task works with (docs/plan/57, Б2): the browser of the chat or nothing. A head built
   * without it needs neither (a chat has no repository since plan 83).
   */
  requirements: taskRequirementsSchema.default(() => ({ ...PLAIN_CHAT })),
  /**
   * How hard the model thinks from the next turn on (owner's request of 26.10.2026): the class of
   * the task, which the client may change while the dialog goes on (`task.setEffort`). A head
   * built without it thinks at `high`, the default of a new dialog.
   */
  effort: reasoningEffortSchema.default('high'),
  /**
   * The model of the next turns (docs/plan/108-chat-models.md, `task.setModel`); a head built
   * without it — the default model.
   */
  model: chatModelSchema.default(defaultChatModel),
  /**
   * The project the chat is in (docs/plan/84-projects.md, ПР2); null — a chat without a project,
   * or a head built before projects.
   */
  project: chatProjectSchema.nullable().default(null),
  /**
   * The service chat «Быстрые правки» (docs/plan/98-quick-edits.md, БПр17): a journal of the quick
   * edits, which takes no words. A head built without it is a chat.
   */
  quick: z.boolean().default(false),
})
export type FeedTaskHead = z.infer<typeof feedTaskHeadSchema>
