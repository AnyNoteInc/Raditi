import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'

import {
  chatDiagramSource,
  diagramRenderOf,
  drawableDiagram,
  enqueueDiagramDraw,
  keptDiagramView,
  markdownDiagramPictures,
  type ChatDiagramSource,
  type PrismaClient,
} from '@repo/db'
import {
  agentEventSchema,
  feedAppearanceChangeText,
  feedArtifactTelegramText,
  feedRowMarkdown,
  isDomainError,
  readFeedRow,
  telegramRowsToldAlone,
  type FeedItem,
  type TelegramButton,
  type AgentEvent,
  type TaskStatus,
  type TelegramDeliverJob,
  type TelegramDiagramJob,
  type TelegramForgetJob,
  type TelegramProgressJob,
  type TelegramSendJob,
  type TelegramTopicJob,
} from '@repo/domain'
import {
  diagramPngRequestSchema,
  messageDiagrams,
  replaceMessageDiagrams,
  type DiagramPngRequest,
  type DiagramPngResponse,
} from '@repo/domain/artifacts'
import {
  codeTelegramParts,
  escapeTelegramHtml,
  markdownToTelegramParts,
  TELEGRAM_LIMITS,
  type InlineKeyboardButton,
  type TelegramApiResult,
  type TelegramBotApi,
} from '@repo/telegram'
import { UnrecoverableError } from 'bullmq'
import { z } from 'zod'

import {
  TELEGRAM_PROGRESS_EVERY_MS,
  TELEGRAM_PROGRESS_MAX_TICKS,
  progressText,
} from './progress-text.ts'

// The bot of the chat in Telegram, the side of core (docs/plan/80-telegram.md, §7): Telegram does
// not reach the server, so core reads the updates of the bot and posts each to web, which answers
// in the chat services; and core alone sends what the bot says — the answers web wrote to the
// outbox, the rows of a pass that ended, the topic of a new chat. Logs carry ids and Telegram's own
// descriptions, never the words of a message.

/** The updates a poll asks for: words, files and presses of buttons. */
export const TELEGRAM_ALLOWED_UPDATES = ['message', 'callback_query'] as const
/** Updates one poll takes at most. */
export const TELEGRAM_POLL_BATCH = 50
/**
 * An update web cannot read (400, 413) is given up after this many answers, so the next ones are
 * not held behind it. Any other failure — web away, a deploy, the database, a secret being rotated —
 * is tried again on every tick: Telegram keeps an update for a day, and a client's words are never
 * dropped for an outage.
 */
export const TELEGRAM_UPDATE_TRIES = 5
/** Web may take a voice of 11 pieces and a file of 20 MB: its slowest path, with room. */
export const TELEGRAM_INTAKE_TIMEOUT_MS = 5 * 60_000
/** How long `getMe` is trusted for whether the bot has topics in private chats. */
export const TELEGRAM_BOT_INFO_MS = 10 * 60_000
/** Kept rows of `telegram_updates`: the largest one always stays, as the next offset. */
export const TELEGRAM_UPDATES_KEPT_MS = 7 * 24 * 3_600_000

export interface TelegramLogger {
  log(line: string): void
  warn(line: string): void
}

export interface TelegramJobsDeps {
  prisma: Pick<
    PrismaClient,
    | 'telegramUpdate'
    | 'task'
    | 'taskTurn'
    | 'taskEvent'
    | 'chatSession'
    | 'channelIdentity'
    | 'artifact'
    | 'chatDiagramRender'
    | 'outboxEvent'
  >
  bot: Pick<
    TelegramBotApi,
    | 'call'
    | 'getMe'
    | 'sendMessage'
    | 'sendPhoto'
    | 'answerCallbackQuery'
    | 'createForumTopic'
    | 'deleteForumTopic'
    | 'editMessageText'
    | 'deleteMessage'
    | 'sendChatAction'
  >
  /** Puts the next edit of the message of the work in the queue `telegram`, `delayMs` later. */
  later: (job: TelegramProgressJob, delayMs: number) => Promise<void>
  /**
   * The PNG of a kept picture of a diagram, drawn by the browser worker
   * (docs/plan/113-document-diagrams.md, СД15); null — no worker: the diagrams stay their text in
   * the messages, as before.
   */
  diagrams: { png(request: DiagramPngRequest): Promise<DiagramPngResponse> } | null
  /**
   * Puts the picture of a diagram of a row in the queue `telegram-diagrams`, one job per diagram:
   * a PNG drawn and uploaded never holds up the messages of the queue `telegram`.
   */
  queueDiagram: (job: TelegramDiagramJob) => Promise<void>
  /** The route `/api/webhooks/telegram` of web, and the secret it checks. */
  intake: { url: string; secret: string }
  /** APP_URL: the bot links to the chats of the cabinet under it. */
  appUrl: string
  fetch?: typeof fetch
  logger: TelegramLogger
  now?: () => Date
}

/**
 * A picture of a diagram not drawn yet (СД15): the job is tried again by the queue's backoff while
 * core draws it. Not a failure of Telegram: no warning, no error in the count of messages.
 */
export class TelegramDiagramPending extends Error {
  constructor() {
    super('The picture of the diagram is not drawn yet')
    this.name = 'TelegramDiagramPending'
  }
}

/**
 * The tries a picture of a diagram waits for at most (СД15): the queue tries a message for about
 * an hour and a half, but a diagram the worker did not draw in about five minutes (10 s doubling)
 * comes as its text, and the next one of the row is not held behind it for hours.
 */
export const TELEGRAM_DIAGRAM_TRIES = 6

/**
 * How long a row waits for the pictures of its diagrams in all (docs/plan/113-document-diagrams.md,
 * СД15), from when its text was sent (`since`): past it every try is the last, so a row of N
 * diagrams no picture comes for gives its texts in about five minutes, not N times as long.
 */
export const TELEGRAM_DIAGRAM_WAIT_MS = 5 * 60 * 1000

/** What became of the picture of a diagram: a photo, its error with the text, its text, none. */
export type TelegramDiagramSent = 'photo' | 'error' | 'text' | 'skipped'

/** A failure of Telegram: its description only, never the request. */
export class TelegramFailure extends Error {
  readonly retryAfterSec: number | undefined

  constructor(method: string, result: Extract<TelegramApiResult<unknown>, { ok: false }>) {
    super(`Telegram ${method} failed: ${result.errorCode ?? '?'} ${result.description}`)
    this.name = 'TelegramFailure'
    this.retryAfterSec = result.retryAfterSec
  }
}

const rawUpdates = z.array(z.looseObject({ update_id: z.number().int().nonnegative() }))

/**
 * The rows of a pass Telegram is told of: what the agent says, never the client's own words. The
 * cards of the scheduled tasks a turn asked for come after the pass was settled and are told alone
 * (`telegramRowsToldAlone`, a deliver job of their own).
 */
const TOLD: ReadonlySet<string> = new Set([
  'feed.result',
  'feed.question',
  'feed.failure',
  'feed.candidate',
  'feed.cancelled',
  'feed.file',
  'feed.file_left',
  'feed.page',
  'feed.page_left',
  'feed.doc_left',
  // Writes in an artifact of the chat's own client the check sent back (plan 88, Ар55).
  'feed.artifact_left',
  // An artifact the turn made or changed (plan 88, Ар55): by title only the client's own.
  'feed.artifact',
  // What the end of a pass did with the memory (docs/plan/84-projects.md, ПР18): a proposal is
  // saved in the cabinet, the button «Открыть в кабинете» leads there.
  'feed.memory_change',
  'feed.memory_left',
  // The repository of a chat's project (docs/plan/84-projects.md, ПР2, ПР13): one line each, the
  // card and its buttons are in the cabinet.
  'feed.repo_changes',
  'feed.repo_left',
  'feed.repo_proposal',
  'feed.repo_action',
  // What the platform found unchecked in the turn (plan 101, С2): its line below the answer.
  'feed.facts',
  // What the end of a pass did with the look of the cabinet (docs/plan/109-appearance.md, §C.6):
  // the card and its buttons are in the cabinet, the button «Открыть в кабинете» leads there.
  'feed.appearance_change',
])

/**
 * The line of a change of the cabinet's look in Telegram (§C.6): words of the platform only, and
 * where to undo or apply it — the cabinet.
 */
export function feedAppearanceTelegramText(
  row: Extract<FeedItem, { type: 'feed.appearance_change' }>,
): string {
  if (row.outcome === 'applied')
    return `${feedAppearanceChangeText(row)} Вернуть как было можно в кабинете.`
  if (row.outcome === 'proposed')
    return 'Агент предлагает новое оформление кабинета. Посмотреть и применить можно в кабинете.'
  return feedAppearanceChangeText(row)
}

/** «Схема N» of a row of `of` diagrams; of a row of one, «Схема». */
const diagramName = (index: number, of: number) => (of === 1 ? 'Схема' : `Схема ${index + 1}`)
const diagramObject = (index: number, of: number) => (of === 1 ? 'Схему' : `Схему ${index + 1}`)

export const telegramJobText = {
  open: 'Открыть в кабинете',
  release: 'Посмотреть и выпустить',
  continue: 'Продолжить',
  topic: (title: string) => `Чат «${title}». Отвечу здесь.`,
  untitled: 'Новый чат',
  // The diagrams of an answer (docs/plan/113-document-diagrams.md, СД15).
  diagramLine: (index: number, of: number) => `${diagramName(index, of)} — картинкой ниже.`,
  diagramCaption: diagramName,
  diagramError: (index: number, of: number, line: number | null) =>
    `${diagramObject(index, of)} не удалось нарисовать: ${line === null ? 'в тексте ошибка' : `ошибка в строке ${line}`}.`,
  diagramText: (index: number, of: number) =>
    `${diagramObject(index, of)} не получилось нарисовать. Её текст:`,
} as const

/** The diagrams of one row a chain of pictures takes at most: `telegramDiagramJobSchema`. */
const MAX_ROW_DIAGRAMS = 50

/**
 * The agent's words of an answer row, where its diagrams are (СД13, СД15): a result and a question
 * about the browser keep them as `message`, a question of the agent as `intro` — the text
 * `chatDiagramSource` reads too. null — a row with no words of the agent.
 */
function answerTextOf(row: FeedItem): string | null {
  if (row.type === 'feed.result') return row.message
  if (row.type !== 'feed.question') return null
  if (row.kind === 'agent') return row.intro
  if (row.kind === 'browser') return row.message ?? null
  return null
}

function withAnswerText(row: FeedItem, text: string): FeedItem {
  if (row.type === 'feed.result') return { ...row, message: text }
  if (row.type === 'feed.question' && row.kind === 'agent') return { ...row, intro: text }
  if (row.type === 'feed.question' && row.kind === 'browser') return { ...row, message: text }
  return row
}

/** The statuses of a chat whose pass goes on: the message of the work stands. */
const WORKING: readonly TaskStatus[] = ['queued', 'preparing', 'running']

/** Telegram refused a message into a topic that is no more. */
const threadGone = (result: Extract<TelegramApiResult<unknown>, { ok: false }>) =>
  result.errorCode === 400 &&
  /thread not found|topic_deleted|TOPIC_ID_INVALID/i.test(result.description)

/** Where the messages of a task's chat go in Telegram, and the workspace of the task. */
interface Place {
  chatId: string
  threadId: number | undefined
  workspaceId: string
}

const keyboardOf = (buttons: readonly (readonly TelegramButton[])[]): InlineKeyboardButton[][] =>
  buttons.map((row) =>
    row.map((button) =>
      'url' in button
        ? { text: button.text, url: button.url }
        : { text: button.text, callback_data: button.data },
    ),
  )

export class TelegramJobs {
  readonly #deps: TelegramJobsDeps
  readonly #failures = new Map<number, number>()
  #topics: { on: boolean; at: number } | undefined

  constructor(deps: TelegramJobsDeps) {
    this.#deps = deps
  }

  #now(): Date {
    return this.#deps.now?.() ?? new Date()
  }

  #chatLink(taskId: string): string {
    return `${this.#deps.appUrl.replace(/\/+$/, '')}/chats/${taskId}`
  }

  /**
   * Reads the updates after the largest one web took and posts each to web, in order. A refusal
   * stops the poll there: the next tick tries the same update; after TELEGRAM_UPDATE_TRIES it is
   * given up and kept as taken, so the updates after it go on.
   */
  async poll(): Promise<number> {
    const { prisma, bot, logger } = this.#deps
    const last = await prisma.telegramUpdate.findFirst({
      orderBy: { updateId: 'desc' },
      select: { updateId: true },
    })
    const body: Record<string, unknown> = {
      timeout: 0,
      limit: TELEGRAM_POLL_BATCH,
      allowed_updates: TELEGRAM_ALLOWED_UPDATES,
    }
    if (last) body.offset = Number(last.updateId) + 1
    const got = await bot.call('getUpdates', body, rawUpdates)
    if (!got.ok) throw new TelegramFailure('getUpdates', got)
    let taken = 0
    for (const update of got.result) {
      if (last && update.update_id <= Number(last.updateId)) continue
      const answer = await this.#post(update)
      if (answer === 'taken') {
        this.#failures.delete(update.update_id)
        taken += 1
        continue
      }
      if (answer === 'later') break
      const tries = (this.#failures.get(update.update_id) ?? 0) + 1
      this.#failures.set(update.update_id, tries)
      if (tries < TELEGRAM_UPDATE_TRIES) break
      logger.warn(`Telegram update ${update.update_id} is given up: web cannot read it`)
      this.#failures.delete(update.update_id)
      await prisma.telegramUpdate.createMany({
        data: [{ updateId: BigInt(update.update_id) }],
        skipDuplicates: true,
      })
    }
    await this.#sweep()
    return taken
  }

  /** `taken`; `unreadable` — web will never take it; `later` — web is away, try again. */
  async #post(update: unknown): Promise<'taken' | 'unreadable' | 'later'> {
    const { intake, logger } = this.#deps
    try {
      const response = await (this.#deps.fetch ?? fetch)(intake.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-telegram-bot-api-secret-token': intake.secret,
        },
        body: JSON.stringify(update),
        signal: AbortSignal.timeout(TELEGRAM_INTAKE_TIMEOUT_MS),
      })
      await response.body?.cancel().catch(() => undefined)
      if (response.ok) return 'taken'
      logger.warn(`Web refused a Telegram update: HTTP ${response.status}`)
      return response.status === 400 || response.status === 413 ? 'unreadable' : 'later'
    } catch (error) {
      logger.warn(
        `Web did not take a Telegram update: ${error instanceof Error ? error.name : 'Error'}`,
      )
      return 'later'
    }
  }

  /**
   * Tells web the client deleted the topic of a chat (owner's request of 15.11.2026): Telegram says
   * nothing to a bot of it, a message into the topic is refused. Web deletes the chat as «Удалить»
   * of the cabinet does; a failure throws, so the job is tried again.
   */
  async #topicGone(chatId: string, threadId: number): Promise<void> {
    const { intake } = this.#deps
    const response = await (this.#deps.fetch ?? fetch)(intake.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-telegram-bot-api-secret-token': intake.secret,
      },
      body: JSON.stringify({ raditi_topic_gone: { chat_id: chatId, thread_id: threadId } }),
      signal: AbortSignal.timeout(TELEGRAM_INTAKE_TIMEOUT_MS),
    })
    await response.body?.cancel().catch(() => undefined)
    if (!response.ok) throw new Error(`Web refused a gone topic: HTTP ${response.status}`)
  }

  /** Forgets the updates of last week, the largest one aside: it is the next offset. */
  async #sweep(): Promise<void> {
    const { prisma } = this.#deps
    const last = await prisma.telegramUpdate.findFirst({
      orderBy: { updateId: 'desc' },
      select: { updateId: true },
    })
    if (!last) return
    await prisma.telegramUpdate.deleteMany({
      where: {
        receivedAt: { lt: new Date(this.#now().getTime() - TELEGRAM_UPDATES_KEPT_MS) },
        updateId: { lt: last.updateId },
      },
    })
  }

  /** The topic of a task's chat in Telegram, when it has one in this Telegram chat. */
  async #placeOf(taskId: string): Promise<Place | null> {
    const task = await this.#deps.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        workspaceId: true,
        deletedAt: true,
        chatSession: { select: { channel: true, externalChatId: true, telegramTopicId: true } },
      },
    })
    const session = task?.chatSession
    if (!task || task.deletedAt !== null || session?.channel !== 'telegram') return null
    if (session.externalChatId === null) return null
    // A Telegram account unlinked since gets nothing of the chat (rule 1).
    const linked = await this.#deps.prisma.channelIdentity.findUnique({
      where: {
        channel_externalId: { channel: 'telegram', externalId: session.externalChatId },
      },
      select: { userId: true },
    })
    if (!linked) return null
    return {
      chatId: session.externalChatId,
      threadId: session.telegramTopicId ?? undefined,
      workspaceId: task.workspaceId,
    }
  }

  async #send(
    chatId: string,
    threadId: number | undefined,
    html: string,
    buttons?: readonly (readonly TelegramButton[])[],
  ): Promise<number | 'gone'> {
    const { bot } = this.#deps
    const options = {
      parseMode: 'HTML' as const,
      ...(threadId === undefined ? {} : { threadId }),
      ...(buttons && buttons.length > 0 ? { inlineKeyboard: keyboardOf(buttons) } : {}),
    }
    const sent = await bot.sendMessage(chatId, html, options)
    if (sent.ok) return sent.result.message_id
    // The client deleted the topic in Telegram: the chat goes in the cabinet too.
    if (threadId !== undefined && threadGone(sent)) {
      await this.#topicGone(chatId, threadId)
      return 'gone'
    }
    // The client blocked the bot or deleted the chat: no try will get through.
    if (sent.errorCode === 403)
      throw new UnrecoverableError(new TelegramFailure('sendMessage', sent).message)
    throw new TelegramFailure('sendMessage', sent)
  }

  /** One message web wrote: an answer to a command, words or a press. */
  async send(job: TelegramSendJob): Promise<void> {
    if (job.pressId !== undefined) {
      // A press older than a few minutes cannot be answered any more: only its message matters.
      await this.#deps.bot.answerCallbackQuery(job.pressId).catch(() => undefined)
    }
    let threadId = job.threadId
    if (job.taskId !== undefined) {
      const place = await this.#placeOf(job.taskId)
      if (place?.chatId === job.chatId && place.threadId !== undefined) threadId = place.threadId
    }
    await this.#send(job.chatId, threadId, escapeTelegramHtml(job.text), job.buttons)
  }

  /**
   * The rows of a pass that ended, in the words of the cabinet, to the chat bound in Telegram; a
   * row told on its own (`eventId`), written after them, alone. The rows told alone are never sent
   * with their pass: a slow pass would send them twice.
   */
  async deliver(job: TelegramDeliverJob): Promise<'sent' | 'skipped'> {
    const { prisma } = this.#deps
    const place = await this.#placeOf(job.taskId)
    if (place === null) return 'skipped'
    if (job.eventId !== undefined) return this.#deliverRow(job, job.eventId, place)
    const turn = await prisma.taskTurn.findUnique({
      where: { taskId_turnNo: { taskId: job.taskId, turnNo: job.turnNo } },
      select: { id: true },
    })
    const events = await prisma.taskEvent.findMany({
      where: {
        taskId: job.taskId,
        clientVisible: true,
        ...(turn ? { turnId: turn.id } : {}),
        type: { in: [...TOLD] },
      },
      orderBy: { id: turn ? 'asc' : 'desc' },
      take: turn ? 40 : 1,
      select: { id: true, type: true, payload: true, createdAt: true },
    })
    if (!turn) events.reverse()
    const rows: FeedItem[] = events.map((event) => ({
      ...readFeedRow(event.type, event.payload),
      id: String(event.id),
      at: event.createdAt.toISOString(),
    }))
    const artifactLines = await this.#artifactLines(job.taskId, rows)
    const told = await this.#diagramLines(job.taskId, place.workspaceId, rows)
    const markdown = told.rows
      // A chat has no site (docs/plan/83-remove-projects.md).
      .map(
        (row) =>
          artifactLines.get(row.id) ??
          (row.type === 'feed.appearance_change'
            ? feedAppearanceTelegramText(row)
            : feedRowMarkdown(row, false)),
      )
      .filter((block): block is string => block !== null)
      .join('\n\n')
    await this.#clearProgress(job.taskId)
    const parts = markdownToTelegramParts(markdown)
    if (parts.length === 0) return 'skipped'
    const buttons: TelegramButton[][] = []
    const ceiling = rows.some((row) => row.type === 'feed.question' && row.kind === 'ceiling')
    if (ceiling) buttons.push([{ text: telegramJobText.continue, data: `go:${job.taskId}` }])
    buttons.push([
      {
        text: job.kind === 'ready' ? telegramJobText.release : telegramJobText.open,
        url: this.#chatLink(job.taskId),
      },
    ])
    const sent = await this.#sendParts(place, parts, buttons)
    // The pictures go after the text it promised them in, never before nor without it.
    if (sent === 'sent') for (const chain of told.chains) await this.#deps.queueDiagram(chain)
    return sent
  }

  /**
   * The answer rows with each diagram replaced by «Схема N — картинкой ниже.», and the first job of
   * the pictures of each row (docs/plan/113-document-diagrams.md, СД15). The texts not drawn yet
   * are asked for now, so the pictures are ready by the time their turn comes. Without a browser
   * worker the rows stay as they are: a diagram is its text, as before. A blank diagram, and one
   * past the 50 a row takes, stays as written.
   */
  async #diagramLines(
    taskId: string,
    workspaceId: string,
    rows: readonly FeedItem[],
  ): Promise<{ rows: FeedItem[]; chains: TelegramDiagramJob[] }> {
    const chains: TelegramDiagramJob[] = []
    if (this.#deps.diagrams === null) return { rows: [...rows], chains }
    const out: FeedItem[] = []
    for (const row of rows) {
      const text = answerTextOf(row)
      const of = text === null ? 0 : Math.min(messageDiagrams(text).length, MAX_ROW_DIAGRAMS)
      if (text === null || of === 0) {
        out.push(row)
        continue
      }
      out.push(
        withAnswerText(
          row,
          replaceMessageDiagrams(text, (diagram, index, raw) =>
            index >= of || diagram.source.trim() === ''
              ? raw
              : telegramJobText.diagramLine(index, of),
          ),
        ),
      )
      await markdownDiagramPictures(this.#deps.prisma, {
        workspaceId,
        markdown: text,
        now: this.#now(),
        enqueue: true,
      })
      // The wait of the row starts with its text: each next job of the chain carries it on.
      chains.push({ taskId, row: row.id, index: 0, of, since: this.#now().getTime() })
    }
    return { rows: out, chains }
  }

  /**
   * The lines of `feed.artifact` rows (docs/plan/88-artifacts.md, Ар55): the title only of a live
   * artifact the chat's own client owns; of another's, or one gone, «Артефакт обновлён». Telegram
   * is the client's own consent (Т1): nobody else's words go there. Files never — the cabinet.
   */
  async #artifactLines(taskId: string, rows: readonly FeedItem[]): Promise<Map<string, string>> {
    const lines = new Map<string, string>()
    const told = rows.filter((row) => row.type === 'feed.artifact')
    if (told.length === 0) return lines
    const { prisma } = this.#deps
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { createdById: true },
    })
    const ids = [
      ...new Set(told.map((row) => (row.type === 'feed.artifact' ? row.artifactId : ''))),
    ]
    const artifacts = await prisma.artifact.findMany({
      where: { id: { in: ids } },
      select: { id: true, title: true, ownerUserId: true, deletedAt: true, takenDownAt: true },
    })
    const byId = new Map(artifacts.map((artifact) => [artifact.id, artifact]))
    for (const row of told) {
      if (row.type !== 'feed.artifact') continue
      const artifact = byId.get(row.artifactId)
      const own =
        artifact !== undefined &&
        task?.createdById != null &&
        artifact.ownerUserId === task.createdById &&
        artifact.deletedAt === null &&
        artifact.takenDownAt === null
      lines.set(
        row.id,
        feedArtifactTelegramText({
          kind: row.kind,
          created: row.created,
          title: own ? artifact.title : null,
        }),
      )
    }
    return lines
  }

  /**
   * A row of a chat told on its own (`telegramRowsToldAlone`): the card of a scheduled task the
   * turn set up, or the one it could not (docs/plan/82-scheduled-tasks.md, Зп33, Зп35). The message
   * of the work is not touched: the pass it belonged to cleared it, and a next one may stand now.
   */
  async #deliverRow(
    job: TelegramDeliverJob,
    eventId: string,
    place: { chatId: string; threadId: number | undefined },
  ): Promise<'sent' | 'skipped'> {
    const event = await this.#deps.prisma.taskEvent.findFirst({
      where: {
        id: BigInt(eventId),
        taskId: job.taskId,
        clientVisible: true,
        type: { in: [...telegramRowsToldAlone] },
      },
      select: { id: true, type: true, payload: true, createdAt: true },
    })
    if (event === null) return 'skipped'
    const row: FeedItem = {
      ...readFeedRow(event.type, event.payload),
      id: String(event.id),
      at: event.createdAt.toISOString(),
    }
    const markdown = feedRowMarkdown(row, false)
    const parts = markdown === null ? [] : markdownToTelegramParts(markdown)
    if (parts.length === 0) return 'skipped'
    return this.#sendParts(place, parts, [
      [{ text: telegramJobText.open, url: this.#chatLink(job.taskId) }],
    ])
  }

  async #sendParts(
    place: { chatId: string; threadId: number | undefined },
    parts: readonly string[],
    buttons: readonly (readonly TelegramButton[])[],
  ): Promise<'sent' | 'skipped'> {
    for (const [index, part] of parts.entries()) {
      const last = index === parts.length - 1
      if (
        (await this.#send(place.chatId, place.threadId, part, last ? buttons : undefined)) ===
        'gone'
      )
        return 'skipped'
    }
    return 'sent'
  }

  /**
   * The picture of a diagram of an answer row, after its text (docs/plan/113-document-diagrams.md,
   * СД15): the kept SVG drawn as PNG by the browser worker and sent with «Схема N» under it. A text
   * that did not parse comes as the line of its error and the text; a picture not drawn yet is asked
   * of core and waited for by the queue's tries, and on the `last` one the text comes instead. Then
   * the next diagram of the row. Logs carry ids, never words.
   */
  async diagram(job: TelegramDiagramJob, last: boolean): Promise<TelegramDiagramSent> {
    const { prisma, diagrams, logger } = this.#deps
    const place = await this.#placeOf(job.taskId)
    if (place === null) return 'skipped'
    const source = await chatDiagramSource(prisma, {
      taskId: job.taskId,
      row: job.row,
      index: job.index,
    })
    let sent: TelegramDiagramSent | 'gone'
    if (source === null) sent = 'skipped'
    else if (diagrams === null || !drawableDiagram(source.source))
      sent = await this.#diagramText(place, job, source)
    else sent = await this.#diagramPicture(place, job, source, diagrams, last)
    if (sent === 'gone') return 'skipped'
    if (sent === 'text')
      logger.log(`Telegram diagram ${job.taskId}/${job.row}/${job.index} was sent as its text`)
    // A blank diagram of the row is passed over: the ones after it still come.
    if (job.index + 1 < job.of) await this.#deps.queueDiagram({ ...job, index: job.index + 1 })
    return sent
  }

  async #diagramPicture(
    place: Place,
    job: TelegramDiagramJob,
    source: ChatDiagramSource,
    diagrams: NonNullable<TelegramJobsDeps['diagrams']>,
    last: boolean,
  ): Promise<TelegramDiagramSent | 'gone'> {
    const kept = keptDiagramView(await diagramRenderOf(this.#deps.prisma, source))
    if (kept?.state === 'failed') {
      const lead = telegramJobText.diagramError(job.index, job.of, kept.line)
      const parts = codeTelegramParts(lead, source.source, source.engine)
      return (await this.#sendParts(place, parts, [])) === 'sent' ? 'error' : 'gone'
    }
    if (kept === null) {
      if (last) return this.#diagramText(place, job, source)
      // One job per text and window: another diagram or the cabinet may have asked already.
      await enqueueDiagramDraw(this.#deps.prisma, { ...source, now: this.#now() })
      throw new TelegramDiagramPending()
    }
    const request: DiagramPngRequest = {
      workspaceId: source.workspaceId,
      svg: kept.svg,
      width: kept.width,
      height: kept.height,
    }
    // A picture the PNG's contract refuses (a side over 20 000 px) is refused on every try: its
    // text at once, not after five minutes of retries.
    if (!diagramPngRequestSchema.safeParse(request).success)
      return this.#diagramText(place, job, source)
    let png: Uint8Array
    try {
      const drawn = await diagrams.png(request)
      png = new Uint8Array(Buffer.from(drawn.png, 'base64'))
    } catch (error) {
      // A PNG too large, and a request the worker refuses, are so on every try; the worker away
      // may come back before the last one.
      const final =
        isDomainError(error) && (error.code === 'RENDER_TOO_LARGE' || error.code === 'BAD_REQUEST')
      if (!last && !final) throw error
      return this.#diagramText(place, job, source)
    }
    if (png.byteLength > TELEGRAM_LIMITS.photoMaxBytes) return this.#diagramText(place, job, source)
    const photo = await this.#deps.bot.sendPhoto(
      place.chatId,
      { bytes: png, fileName: `diagram-${job.index + 1}.png` },
      {
        caption: telegramJobText.diagramCaption(job.index, job.of),
        ...(place.threadId === undefined ? {} : { threadId: place.threadId }),
      },
    )
    if (photo.ok) return 'photo'
    if (place.threadId !== undefined && threadGone(photo)) {
      await this.#topicGone(place.chatId, place.threadId)
      return 'gone'
    }
    if (photo.errorCode === 403)
      throw new UnrecoverableError(new TelegramFailure('sendPhoto', photo).message)
    // Telegram refused the picture itself — its size or its proportions: the text tells as much.
    if (photo.errorCode === 400 || photo.errorCode === 413)
      return this.#diagramText(place, job, source)
    throw new TelegramFailure('sendPhoto', photo)
  }

  /** A diagram without a picture: «Схему N не получилось нарисовать. Её текст:» and the text. */
  async #diagramText(
    place: Place,
    job: TelegramDiagramJob,
    source: ChatDiagramSource,
  ): Promise<'text' | 'gone'> {
    const lead = telegramJobText.diagramText(job.index, job.of)
    const parts = codeTelegramParts(lead, source.source, source.engine)
    return (await this.#sendParts(place, parts, [])) === 'sent' ? 'text' : 'gone'
  }

  /**
   * A chat started in Telegram outside a topic gets its own topic, when the bot has topics in
   * private chats; the answers of the agent go there.
   */
  async topic(job: TelegramTopicJob): Promise<'opened' | 'skipped'> {
    const { prisma, bot, logger } = this.#deps
    const task = await prisma.task.findUnique({
      where: { id: job.taskId },
      select: {
        title: true,
        deletedAt: true,
        chatSession: {
          select: { id: true, channel: true, externalChatId: true, telegramTopicId: true },
        },
      },
    })
    const session = task?.chatSession
    if (!task || task.deletedAt !== null || session?.channel !== 'telegram') return 'skipped'
    if (session.telegramTopicId !== null || session.externalChatId === null) return 'skipped'
    if (!(await this.#topicsOn())) return 'skipped'
    const title = task.title?.trim() || telegramJobText.untitled
    const made = await bot.createForumTopic(session.externalChatId, title)
    if (!made.ok) {
      // A client of Telegram that has no topics: the chat goes on without one.
      if (made.errorCode === 400) {
        logger.warn(`Telegram createForumTopic refused: ${made.description}`)
        return 'skipped'
      }
      throw new TelegramFailure('createForumTopic', made)
    }
    const threadId = made.result.message_thread_id
    const { count } = await prisma.chatSession.updateMany({
      where: { id: session.id, telegramTopicId: null },
      data: { telegramTopicId: threadId },
    })
    if (count === 0) return 'skipped'
    await this.#send(
      session.externalChatId,
      threadId,
      escapeTelegramHtml(telegramJobText.topic(title)),
      [[{ text: telegramJobText.open, url: this.#chatLink(job.taskId) }]],
    )
    return 'opened'
  }

  /**
   * The message of the work of the agent (owner's request of 15.11.2026): sent once, then edited
   * every TELEGRAM_PROGRESS_EVERY_MS while the pass goes on, with «печатает…» above the field; the
   * answer of the pass deletes it. A newer run of it takes the message over, an older one stops.
   */
  async progress(job: TelegramProgressJob): Promise<'ticked' | 'stopped' | 'skipped'> {
    const { prisma, bot } = this.#deps
    if (job.pressId !== undefined) await bot.answerCallbackQuery(job.pressId).catch(() => undefined)
    const place = await this.#placeOf(job.taskId)
    if (place === null) return 'skipped'
    const task = await prisma.task.findUniqueOrThrow({
      where: { id: job.taskId },
      select: {
        status: true,
        chatSession: {
          select: { id: true, telegramProgressId: true, telegramProgressChain: true },
        },
      },
    })
    const session = task.chatSession!
    if (job.chain !== undefined && session.telegramProgressChain !== job.chain) return 'skipped'
    if (!WORKING.includes(task.status)) {
      // The pass ended: its answer deletes the message; a stop or a failure without one, here.
      if (job.chain !== undefined) await this.#clearProgress(job.taskId)
      return 'stopped'
    }
    const chain = job.chain ?? randomUUID()
    if (job.chain === undefined)
      await prisma.chatSession.update({
        where: { id: session.id },
        data: { telegramProgressChain: chain },
      })
    const tick = job.tick ?? 0
    const text = escapeTelegramHtml(
      progressText({
        tick,
        status: task.status,
        event: await this.#lastEvent(job.taskId),
        elapsedMs: this.#now().getTime() - (await this.#since(job.taskId)).getTime(),
      }),
    )
    const buttons: TelegramButton[][] = [
      [
        { text: 'Остановить', data: `stop:${job.taskId}` },
        { text: telegramJobText.open, url: this.#chatLink(job.taskId) },
      ],
    ]
    let messageId = session.telegramProgressId
    if (messageId !== null) {
      const edited = await bot.editMessageText(place.chatId, messageId, text, {
        inlineKeyboard: keyboardOf(buttons),
      })
      if (!edited.ok && !/not modified/i.test(edited.description)) {
        // The client deleted the message: a new one takes its place.
        if (/not found|can't be edited/i.test(edited.description)) messageId = null
        else throw new TelegramFailure('editMessageText', edited)
      }
    }
    if (messageId === null) {
      const sent = await this.#send(place.chatId, place.threadId, text, buttons)
      if (sent === 'gone') return 'stopped'
      const { count } = await prisma.chatSession.updateMany({
        where: { id: session.id, telegramProgressChain: chain },
        data: { telegramProgressId: sent },
      })
      // Taken over meanwhile: this message is not the one that stays.
      if (count === 0) await bot.deleteMessage(place.chatId, sent).catch(() => undefined)
    }
    await bot.sendChatAction(place.chatId, 'typing', place.threadId).catch(() => undefined)
    if (tick < TELEGRAM_PROGRESS_MAX_TICKS)
      await this.#deps.later(
        { taskId: job.taskId, chain, tick: tick + 1 },
        TELEGRAM_PROGRESS_EVERY_MS,
      )
    return 'ticked'
  }

  /** Deletes the message of the work of a task, if it has one, and stops its run. */
  async #clearProgress(taskId: string): Promise<void> {
    const { prisma, bot } = this.#deps
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: {
        chatSession: {
          select: {
            id: true,
            externalChatId: true,
            telegramProgressId: true,
            telegramProgressChain: true,
          },
        },
      },
    })
    const session = task?.chatSession
    if (!session || (session.telegramProgressId === null && session.telegramProgressChain === null))
      return
    const { externalChatId, telegramProgressId } = session
    await prisma.chatSession.update({
      where: { id: session.id },
      data: { telegramProgressId: null, telegramProgressChain: null },
    })
    if (telegramProgressId !== null && externalChatId !== null)
      await bot.deleteMessage(externalChatId, telegramProgressId).catch(() => undefined)
  }

  /** The last event of the agent in the pass going on, from the journal of the turn. */
  async #lastEvent(taskId: string): Promise<AgentEvent | null> {
    const row = await this.#deps.prisma.taskEvent.findFirst({
      where: { taskId, type: 'turn.output' },
      orderBy: { id: 'desc' },
      select: { payload: true },
    })
    const events = (row?.payload as { events?: unknown } | null)?.events
    if (!Array.isArray(events)) return null
    for (let index = events.length - 1; index >= 0; index--) {
      const parsed = agentEventSchema.safeParse(events[index])
      if (parsed.success && !['started', 'usage', 'completed', 'failed'].includes(parsed.data.type))
        return parsed.data
    }
    return null
  }

  /** When the client's words of this pass came: the last request of the chat. */
  async #since(taskId: string): Promise<Date> {
    const row = await this.#deps.prisma.taskEvent.findFirst({
      where: { taskId, type: 'feed.request' },
      orderBy: { id: 'desc' },
      select: { createdAt: true },
    })
    return row?.createdAt ?? this.#now()
  }

  /** A chat deleted in the cabinet: its topic goes with all its messages. */
  async forget(job: TelegramForgetJob): Promise<'deleted' | 'skipped'> {
    const done = await this.#deps.bot.deleteForumTopic(job.chatId, job.threadId)
    if (done.ok) return 'deleted'
    // The topic is gone already, or the client blocked the bot: nothing is left to delete.
    if (done.errorCode === 400 || done.errorCode === 403) return 'skipped'
    throw new TelegramFailure('deleteForumTopic', done)
  }

  async #topicsOn(): Promise<boolean> {
    const now = this.#now().getTime()
    if (this.#topics && now - this.#topics.at < TELEGRAM_BOT_INFO_MS) return this.#topics.on
    const me = await this.#deps.bot.getMe()
    if (!me.ok) throw new TelegramFailure('getMe', me)
    this.#topics = { on: me.result.has_topics_enabled === true, at: now }
    return this.#topics.on
  }
}
