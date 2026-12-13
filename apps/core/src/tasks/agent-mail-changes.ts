import {
  agentMailEnabled,
  agentMailRecipient,
  agentMailWithinDailyLimits,
  closeAgentMail,
  enqueueTelegramDeliver,
  failAgentMailTurn,
  insertFeedEvent,
  pendingAgentMails,
  type PendingAgentMail,
  type PrismaClient,
} from '@repo/db'
import {
  agentMailPreviewOf,
  feedText,
  instructionsLookLikeSecret,
  isDomainError,
  looksLikeSecret,
  mailAttachmentNames,
  mailReservationPayloadSchema,
  type MailLeftReason,
  type MailReservationPayload,
} from '@repo/domain'
import {
  enqueueNotification,
  prepareMailAttachments,
  type MailFileDeps,
  type QueuedMailAttachments,
} from '@repo/notifications'

// The letters of a turn of the built-in MCP «Почта» (docs/plan/107-agent-mail.md, Пч3–Пч8):
// `mail_send` reserved each during the turn; at the end of a completed pass core checks each again
// and sends it — only core knows the keys of the turn and the values of the client. A letter whose
// subject or body holds one of them, or looks like a secret, is never sent; nor one of a workspace
// that turned «Почта» off since, of an author whose address is not verified, or over the daily
// limits. A sent letter goes to the outbox (`agent.letter` → SendSay) in the transaction that closes
// it and writes `feed.mail_sent`; one not sent is told by `feed.mail_left` with its reason and no
// word of it. A failed or cancelled pass sends none and tells each. A chat bound to Telegram gets
// these rows there too, on their own (`telegramRowsToldAlone`). The logs name codes only — never an
// address, a subject or a body.

type Refuses = (text: string) => 'turn_key' | 'client_value' | null

/** The page of the cabinet where «Почта» is turned off. */
export const AGENT_MAIL_SETTINGS_PATH = '/settings/builtin-mcp'

export interface AgentMailChangesDependencies {
  db: MailFileDeps['db'] &
    Pick<
      PrismaClient,
      | '$transaction'
      | 'mailReservation'
      | 'outboxEvent'
      | 'task'
      | 'taskEvent'
      | 'taskTurn'
      | 'workspaceBuiltinMcp'
    >
  storage?: MailFileDeps['storage']
  /** The public origin of the cabinet (APP_URL): the letter links to the chat and settings under it. */
  appUrl: string
  logger?: { log(message: string): void; warn(message: string): void }
  now?: () => Date
}

interface Where {
  taskId: string
  turn: number
  turnId: string | null
  inboxPaths: readonly string[]
}

export class AgentMailChanges {
  readonly #deps: AgentMailChangesDependencies
  readonly #now: () => Date

  constructor(deps: AgentMailChangesDependencies) {
    this.#deps = deps
    this.#now = deps.now ?? (() => new Date())
  }

  /**
   * The letters of a completed pass, in the order reserved. `refusesText` null — Vault did not
   * answer, or the pass was ended by the sweep: nothing can be checked, every letter is closed
   * failed and told. Once per turn: a letter is closed in the transaction that sends it, so a second
   * call finds none. Never throws.
   */
  async apply(
    taskId: string,
    turn: number,
    refusesText: Refuses | null,
    inboxPaths: readonly string[] = [],
  ): Promise<void> {
    const { db, logger } = this.#deps
    try {
      const pending = await pendingAgentMails(db, taskId, turn)
      if (pending.length === 0) return
      const where: Where = { taskId, turn, turnId: await this.#turnId(taskId, turn), inboxPaths }
      for (const letter of pending) await this.#one(letter, where, refusesText)
    } catch (error) {
      logger?.warn(
        `agent_mail_failed task=${taskId} turn=${turn} reason=${isDomainError(error) ? error.code : 'unknown'}`,
      )
    }
  }

  /** The letters of a failed or cancelled pass: closed, never sent, each told. Never throws. */
  async fail(taskId: string, turn: number): Promise<void> {
    const { db, logger } = this.#deps
    try {
      const closed = await failAgentMailTurn(db, taskId, turn)
      if (closed.length === 0) return
      const where: Where = {
        taskId,
        turn,
        turnId: await this.#turnId(taskId, turn),
        inboxPaths: [],
      }
      for (const _id of closed) await this.#tell(where, 'failed')
      logger?.log(`agent_mail_turn_failed task=${taskId} turn=${turn} count=${closed.length}`)
    } catch {
      logger?.warn(`agent_mail_fail_failed task=${taskId} turn=${turn}`)
    }
  }

  async #one(letter: PendingAgentMail, where: Where, refusesText: Refuses | null): Promise<void> {
    const { db, logger } = this.#deps
    try {
      const payload = mailReservationPayloadSchema.safeParse(letter.payload)
      if (!payload.success) return await this.#left(letter, where, 'failed', 'invalid')
      if (!refusesText) return await this.#left(letter, where, 'failed', 'unchecked')
      if (refusedAsSecret(payload.data, refusesText))
        return await this.#left(letter, where, 'refused', 'secret')
      if (!(await agentMailEnabled(db, letter.workspaceId)))
        return await this.#left(letter, where, 'refused', 'off')
      const recipient = await agentMailRecipient(db, where.taskId)
      // The author is the one the letter was reserved for, with the address verified now.
      if (recipient === null || !recipient.verified || recipient.userId !== letter.userId)
        return await this.#left(letter, where, 'refused', 'unverified')
      let attachments: QueuedMailAttachments | undefined
      if (payload.data.attachments) {
        const { storage } = this.#deps
        if (!storage) return await this.#left(letter, where, 'failed', 'failed')
        const result = await prepareMailAttachments(
          { db, storage },
          { ...where, workspaceId: letter.workspaceId },
          payload.data.attachments,
          refusesText,
        )
        if (typeof result === 'string')
          return await this.#left(letter, where, result === 'failed' ? 'failed' : 'refused', result)
        attachments = result
      }
      const sent = await this.#send(letter, payload.data, recipient.email, where, attachments)
      if (sent === 'limit') return await this.#left(letter, where, 'refused', 'limit')
      if (sent === null) return
      logger?.log(`agent_mail_sent task=${where.taskId} turn=${where.turn}`)
      await this.#telegram(where, sent)
    } catch (error) {
      logger?.warn(
        `agent_mail_letter_failed task=${where.taskId} turn=${where.turn} reason=${isDomainError(error) ? error.code : 'unknown'}`,
      )
      await this.#left(letter, where, 'failed', 'failed').catch(() => {
        logger?.warn(`agent_mail_left_failed task=${where.taskId} turn=${where.turn}`)
      })
    }
  }

  /**
   * One transaction: the daily limits counted under the lock of the workspace, the letter closed
   * `done`, the notification in the outbox, the row of the chat. The id of the row; null — the
   * letter was closed already; `limit` — over the daily limits, nothing written.
   */
  async #send(
    letter: PendingAgentMail,
    payload: MailReservationPayload,
    to: string,
    where: Where,
    attachments?: QueuedMailAttachments,
  ): Promise<bigint | 'limit' | null> {
    const { db, appUrl } = this.#deps
    const now = this.#now()
    return db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mail-workspace:${letter.workspaceId}`}, 0))`
      const within = await agentMailWithinDailyLimits(tx, {
        userId: letter.userId,
        workspaceId: letter.workspaceId,
        now,
      })
      if (!within) return 'limit' as const
      if (!(await closeAgentMail(tx, letter.id, 'done', 'sent'))) return null
      await enqueueNotification(
        'agent.letter',
        {
          to,
          subject: payload.subject,
          body: payload.body,
          chatUrl: `${appUrl}/chats/${where.taskId}`,
          settingsUrl: `${appUrl}${AGENT_MAIL_SETTINGS_PATH}`,
          ...(attachments ? { attachments } : {}),
        },
        { db: tx, dedupeKey: `agent.letter:${letter.id}` },
      )
      return insertFeedEvent(tx, {
        taskId: where.taskId,
        turnId: where.turnId,
        row: {
          type: 'feed.mail_sent',
          payload: {
            v: 1,
            reservedId: letter.id,
            subject: feedText(payload.subject).trim(),
            preview: agentMailPreviewOf(payload.body),
            ...(attachments
              ? { attachmentNames: mailAttachmentNames(attachments.files.map((file) => file.name)) }
              : {}),
          },
        },
      })
    })
  }

  /** A letter closed unsent, told by its reason alone. */
  async #left(
    letter: Pick<PendingAgentMail, 'id'>,
    where: Where,
    outcome: 'refused' | 'failed',
    reason: MailLeftReason | 'invalid' | 'unchecked',
  ): Promise<void> {
    if (!(await closeAgentMail(this.#deps.db, letter.id, outcome, reason))) return
    this.#deps.logger?.warn(
      `agent_mail_not_sent task=${where.taskId} turn=${where.turn} reason=${reason}`,
    )
    await this.#tell(where, outcome === 'failed' ? 'failed' : (reason as MailLeftReason))
  }

  async #tell(where: Where, reason: MailLeftReason): Promise<void> {
    const eventId = await insertFeedEvent(this.#deps.db, {
      taskId: where.taskId,
      turnId: where.turnId,
      row: { type: 'feed.mail_left', payload: { v: 1, reason } },
    })
    await this.#telegram(where, eventId)
  }

  /**
   * A row of this end of a turn, to the chat bound in Telegram (`enqueueTelegramDeliver` writes
   * nothing for one that is not): on its own and once — the job is keyed by the row. Never throws.
   */
  async #telegram(where: Where, eventId: bigint): Promise<void> {
    const { db, logger } = this.#deps
    try {
      const chat = await db.task.findUnique({
        where: { id: where.taskId },
        select: { attempt: true },
      })
      if (!chat) return
      await enqueueTelegramDeliver(db, {
        taskId: where.taskId,
        kind: 'answered',
        attempt: Math.max(1, chat.attempt),
        turnNo: where.turn,
        eventId: String(eventId),
      })
    } catch {
      logger?.warn(`agent_mail_telegram_failed task=${where.taskId} turn=${where.turn}`)
    }
  }

  async #turnId(taskId: string, turn: number): Promise<string | null> {
    const row = await this.#deps.db.taskTurn
      .findFirst({ where: { taskId, turnNo: turn }, select: { id: true } })
      .catch(() => null)
    return row?.id ?? null
  }
}

/**
 * A key of the turn, a value of the client, or the shape of a password or a key in the subject or
 * the body (Пч4). The body is read in pieces: `looksLikeSecret` refuses any text longer than its
 * own limit.
 */
function refusedAsSecret(letter: MailReservationPayload, refusesText: Refuses): boolean {
  return (
    refusesText(letter.subject) !== null ||
    refusesText(letter.body) !== null ||
    looksLikeSecret(letter.subject) ||
    instructionsLookLikeSecret(letter.body)
  )
}
