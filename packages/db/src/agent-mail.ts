import {
  AGENT_MAIL_WINDOW_MS,
  agentMailLimits,
  builtinMcpEnabledOf,
  mailDailyLimit,
  mailEmailUnverified,
  mailNoRecipient,
  mailReservationPayloadSchema,
  mailTurnLimit,
  type MailReservationPayload,
} from '@repo/domain'

import type { Prisma, PrismaClient } from './generated/prisma/client.ts'
import { uuidv7 } from './uuidv7.ts'

// The letters of the built-in MCP server «Почта» (docs/plan/107-agent-mail.md, Пч2–Пч8): `mail_send`
// reserves one in a turn, core sends it at the end of a completed pass. The recipient is always the
// chat's author, by `tasks.created_by_id`, and only with a verified email: no argument of the model
// ever names an address. Nothing here sends a letter.

type Tx = Prisma.TransactionClient

/** The recipient of the letters of a chat: its author, with whether the address is verified. */
export interface AgentMailRecipient {
  userId: string
  email: string
  verified: boolean
}

/** The author of a chat as the recipient of its letters; null — a chat without an author. */
export async function agentMailRecipient(
  db: Pick<Tx, 'task'>,
  taskId: string,
): Promise<AgentMailRecipient | null> {
  const task = await db.task.findUnique({
    where: { id: taskId },
    select: { createdBy: { select: { id: true, email: true, emailVerified: true } } },
  })
  const user = task?.createdBy
  if (!user) return null
  return { userId: user.id, email: user.email, verified: user.emailVerified }
}

/** Whether the built-in server «Почта» is on in a workspace now, its default included (Пч1). */
export async function agentMailEnabled(
  db: Pick<Tx, 'workspaceBuiltinMcp'>,
  workspaceId: string,
): Promise<boolean> {
  const rows = await db.workspaceBuiltinMcp.findMany({
    where: { workspaceId },
    select: { server: true, enabled: true },
  })
  return builtinMcpEnabledOf(rows).includes('mail')
}

/**
 * The letters sent (or still open) in the rolling window: by the user and by the workspace. A
 * refused or failed letter does not count — it never left.
 */
async function sentInWindow(
  tx: Pick<Tx, 'mailReservation'>,
  input: { userId: string; workspaceId: string; now: Date },
): Promise<{ user: number; workspace: number }> {
  const since = new Date(input.now.getTime() - AGENT_MAIL_WINDOW_MS)
  const counted = { createdAt: { gte: since }, OR: [{ outcome: null }, { outcome: 'done' }] }
  const [user, workspace] = await Promise.all([
    tx.mailReservation.count({ where: { userId: input.userId, ...counted } }),
    tx.mailReservation.count({ where: { workspaceId: input.workspaceId, ...counted } }),
  ])
  return { user, workspace }
}

/**
 * Whether one more letter fits the daily limits of the user and of the workspace at the moment core
 * sends it (Пч5): only the letters already sent count — the one being sent is still open.
 */
export async function agentMailWithinDailyLimits(
  db: Pick<Tx, 'mailReservation'>,
  input: { userId: string; workspaceId: string; now: Date },
): Promise<boolean> {
  const since = new Date(input.now.getTime() - AGENT_MAIL_WINDOW_MS)
  const done = { createdAt: { gte: since }, outcome: 'done' }
  const [user, workspace] = await Promise.all([
    db.mailReservation.count({ where: { userId: input.userId, ...done } }),
    db.mailReservation.count({ where: { workspaceId: input.workspaceId, ...done } }),
  ])
  return user < agentMailLimits.perUserDay && workspace < agentMailLimits.perWorkspaceDay
}

/**
 * `mail_send`: at most `agentMailLimits.perTurn` letters a turn and within the daily limits (Пч5),
 * only to the verified email of the chat's author (Пч2). The checks and the row in one transaction,
 * under the lock of the turn.
 */
export async function reserveAgentMail(
  db: Pick<PrismaClient, '$transaction'>,
  input: {
    workspaceId: string
    taskId: string
    turnNo: number
    letter: MailReservationPayload
    now?: Date
  },
): Promise<{ reservationId: string }> {
  const payload = mailReservationPayloadSchema.parse(input.letter)
  const now = input.now ?? new Date()
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mail-turn:${input.taskId}:${input.turnNo}`}, 0))`
    const recipient = await agentMailRecipient(tx, input.taskId)
    if (recipient === null) throw mailNoRecipient()
    if (!recipient.verified) throw mailEmailUnverified()
    const open = await tx.mailReservation.count({
      where: { taskId: input.taskId, turnNo: input.turnNo },
    })
    if (open >= agentMailLimits.perTurn) throw mailTurnLimit()
    const sent = await sentInWindow(tx, {
      userId: recipient.userId,
      workspaceId: input.workspaceId,
      now,
    })
    if (
      sent.user >= agentMailLimits.perUserDay ||
      sent.workspace >= agentMailLimits.perWorkspaceDay
    )
      throw mailDailyLimit()
    const row = await tx.mailReservation.create({
      data: {
        id: uuidv7(),
        workspaceId: input.workspaceId,
        taskId: input.taskId,
        turnNo: input.turnNo,
        userId: recipient.userId,
        payload,
        createdAt: now,
      },
      select: { id: true },
    })
    return { reservationId: row.id }
  })
}

export interface PendingAgentMail {
  id: string
  workspaceId: string
  userId: string
  payload: unknown
}

/** The open letters of a turn, in the order reserved. */
export async function pendingAgentMails(
  db: Pick<PrismaClient, 'mailReservation'>,
  taskId: string,
  turnNo: number,
): Promise<PendingAgentMail[]> {
  return db.mailReservation.findMany({
    where: { taskId, turnNo, outcome: null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, workspaceId: true, userId: true, payload: true },
  })
}

/** Closes an open letter; false — it was closed already. */
export async function closeAgentMail(
  db: Pick<Tx, 'mailReservation'>,
  id: string,
  outcome: 'done' | 'refused' | 'failed',
  reason: string,
): Promise<boolean> {
  const closed = await db.mailReservation.updateMany({
    where: { id, outcome: null },
    data: {
      outcome,
      reason: reason.slice(0, 24),
      closedAt: new Date(),
      // A letter that never left keeps none of its words: it may hold what looked like a secret.
      ...(outcome === 'done' ? {} : { payload: {} }),
    },
  })
  return closed.count > 0
}

/** The letters of a failed or cancelled pass, closed at once, never sent. Their ids. */
export async function failAgentMailTurn(
  db: Pick<PrismaClient, '$transaction'>,
  taskId: string,
  turnNo: number,
): Promise<string[]> {
  return db.$transaction(async (tx) => {
    const open = await tx.mailReservation.findMany({
      where: { taskId, turnNo, outcome: null },
      select: { id: true },
    })
    if (open.length === 0) return []
    await tx.mailReservation.updateMany({
      where: { id: { in: open.map((row) => row.id) }, outcome: null },
      data: { outcome: 'failed', reason: 'failed', closedAt: new Date(), payload: {} },
    })
    return open.map((row) => row.id)
  })
}

/**
 * The letters of passes that never ended, older than `before`, of a task with no turn assigned
 * now: closed failed, never sent (Пч8). The count.
 */
export async function closeStaleAgentMails(
  db: Pick<PrismaClient, 'mailReservation'>,
  before: Date,
): Promise<number> {
  const closed = await db.mailReservation.updateMany({
    where: {
      outcome: null,
      createdAt: { lt: before },
      task: { turnAssignments: { none: { finishedAt: null } } },
    },
    data: { outcome: 'failed', reason: 'failed', closedAt: new Date(), payload: {} },
  })
  return closed.count
}
