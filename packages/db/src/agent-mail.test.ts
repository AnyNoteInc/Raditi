import { randomUUID } from 'node:crypto'

import { agentMailLimits, isDomainError } from '@repo/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  createMigratedSchema,
  schemaClient,
  type MigratedSchema,
} from '../prisma/migrated-schema.ts'
import {
  agentMailEnabled,
  agentMailRecipient,
  agentMailWithinDailyLimits,
  closeAgentMail,
  closeStaleAgentMails,
  failAgentMailTurn,
  pendingAgentMails,
  reserveAgentMail,
} from './agent-mail.ts'
import type { PrismaClient } from './generated/prisma/client.ts'
import { uuidv7 } from './uuidv7.ts'

const databaseUrl = process.env.DATABASE_URL
const letter = { subject: 'Сводка за неделю', body: 'Продажи выросли.' }

async function codeOf(act: () => Promise<unknown>): Promise<string | null> {
  try {
    await act()
    return null
  } catch (error) {
    return isDomainError(error) ? error.code : String(error)
  }
}

describe.skipIf(!databaseUrl)('PostgreSQL: the letters of the agent (plan 107, Пч2–Пч8)', () => {
  let schema: MigratedSchema
  let db: PrismaClient

  beforeAll(async () => {
    schema = await createMigratedSchema(databaseUrl ?? '', 'agent_mail')
    await schema.migrate()
    db = schemaClient(databaseUrl ?? '', schema)
  }, 60_000)
  afterAll(async () => {
    await db?.$disconnect()
    await schema?.drop()
  })

  async function owner(verified = true) {
    const user = await db.user.create({
      data: { name: 'Synthetic', email: `${randomUUID()}@example.test`, emailVerified: verified },
    })
    const workspace = await db.workspace.create({
      data: { name: 'Synthetic', dataClass: 'synthetic', createdById: user.id },
    })
    await db.member.create({ data: { workspaceId: workspace.id, userId: user.id, role: 'owner' } })
    const chat = (author: string | null = user.id) =>
      db.task.create({
        data: { workspaceId: workspace.id, createdById: author },
        select: { id: true },
      })
    return { user, workspace, chat }
  }

  /** A letter written straight into the table: the daily counts and the sweep read these. */
  const row = (input: {
    workspaceId: string
    taskId: string
    userId: string
    outcome?: 'done' | 'refused' | 'failed' | null
    createdAt?: Date
    turnNo?: number
  }) =>
    db.mailReservation.create({
      data: {
        id: uuidv7(),
        workspaceId: input.workspaceId,
        taskId: input.taskId,
        userId: input.userId,
        turnNo: input.turnNo ?? 0,
        payload: letter,
        outcome: input.outcome ?? null,
        reason: input.outcome ? 'sent' : null,
        closedAt: input.outcome ? new Date() : null,
        createdAt: input.createdAt ?? new Date(),
      },
    })

  it('reserves at most three letters a turn, to the author, in the order asked', async () => {
    const { user, workspace, chat } = await owner()
    const task = await chat()
    const reserve = (turnNo = 1) =>
      reserveAgentMail(db, { workspaceId: workspace.id, taskId: task.id, turnNo, letter })
    const ids: string[] = []
    for (let i = 0; i < agentMailLimits.perTurn; i++) ids.push((await reserve()).reservationId)
    expect(await codeOf(() => reserve())).toBe('MAIL_TURN_LIMIT')
    // The next turn has its own three.
    expect(await codeOf(() => reserve(2))).toBeNull()
    const pending = await pendingAgentMails(db, task.id, 1)
    expect(pending.map((open) => open.id)).toEqual(ids)
    expect(pending[0]).toMatchObject({
      workspaceId: workspace.id,
      userId: user.id,
      payload: letter,
    })
    expect(await agentMailRecipient(db, task.id)).toEqual({
      userId: user.id,
      email: user.email,
      verified: true,
    })
  })

  it('refuses an author whose address is not verified, and a chat without an author', async () => {
    const unverified = await owner(false)
    const task = await unverified.chat()
    expect(
      await codeOf(() =>
        reserveAgentMail(db, {
          workspaceId: unverified.workspace.id,
          taskId: task.id,
          turnNo: 1,
          letter,
        }),
      ),
    ).toBe('MAIL_EMAIL_UNVERIFIED')
    const orphan = await unverified.chat(null)
    expect(await agentMailRecipient(db, orphan.id)).toBeNull()
    expect(
      await codeOf(() =>
        reserveAgentMail(db, {
          workspaceId: unverified.workspace.id,
          taskId: orphan.id,
          turnNo: 1,
          letter,
        }),
      ),
    ).toBe('MAIL_NO_RECIPIENT')
  })

  it('refuses a payload with a recipient of its own', async () => {
    const { workspace, chat } = await owner()
    const task = await chat()
    await expect(
      reserveAgentMail(db, {
        workspaceId: workspace.id,
        taskId: task.id,
        turnNo: 1,
        letter: { ...letter, to: 'evil@example.test' } as typeof letter,
      }),
    ).rejects.toThrow()
  })

  it('counts the letters sent in a day by the user, not the refused or older ones', async () => {
    const { user, workspace, chat } = await owner()
    const task = await chat()
    const base = { workspaceId: workspace.id, taskId: task.id, userId: user.id }
    const now = new Date()
    for (let i = 0; i < agentMailLimits.perUserDay - 1; i++) await row({ ...base, outcome: 'done' })
    await row({ ...base, outcome: 'refused' })
    await row({ ...base, outcome: 'done', createdAt: new Date(now.getTime() - 25 * 3600_000) })
    const limits = { userId: user.id, workspaceId: workspace.id, now }
    expect(await agentMailWithinDailyLimits(db, limits)).toBe(true)
    // An open one counts at reservation, never at sending: it is the one being sent.
    const open = await reserveAgentMail(db, {
      workspaceId: workspace.id,
      taskId: task.id,
      turnNo: 1,
      letter,
    })
    expect(await agentMailWithinDailyLimits(db, limits)).toBe(true)
    expect(
      await codeOf(() =>
        reserveAgentMail(db, { workspaceId: workspace.id, taskId: task.id, turnNo: 2, letter }),
      ),
    ).toBe('MAIL_DAILY_LIMIT')
    expect(await closeAgentMail(db, open.reservationId, 'done', 'sent')).toBe(true)
    expect(await agentMailWithinDailyLimits(db, limits)).toBe(false)
  })

  it('counts the letters of the whole workspace against its own limit', async () => {
    const { user, workspace, chat } = await owner()
    const task = await chat()
    const other = await db.user.create({
      data: { name: 'Synthetic', email: `${randomUUID()}@example.test`, emailVerified: true },
    })
    await db.member.create({
      data: { workspaceId: workspace.id, userId: other.id, role: 'member' },
    })
    for (let i = 0; i < agentMailLimits.perWorkspaceDay; i++)
      await row({ workspaceId: workspace.id, taskId: task.id, userId: other.id, outcome: 'done' })
    expect(
      await agentMailWithinDailyLimits(db, {
        userId: user.id,
        workspaceId: workspace.id,
        now: new Date(),
      }),
    ).toBe(false)
  })

  it('closes a letter once, and a failed turn closes its open letters once', async () => {
    const { workspace, chat } = await owner()
    const task = await chat()
    const reserve = () =>
      reserveAgentMail(db, { workspaceId: workspace.id, taskId: task.id, turnNo: 1, letter })
    const sent = await reserve()
    const a = await reserve()
    const b = await reserve()
    expect(await closeAgentMail(db, sent.reservationId, 'done', 'sent')).toBe(true)
    expect(await closeAgentMail(db, sent.reservationId, 'refused', 'secret')).toBe(false)
    expect((await failAgentMailTurn(db, task.id, 1)).sort()).toEqual(
      [a.reservationId, b.reservationId].sort(),
    )
    expect(await failAgentMailTurn(db, task.id, 1)).toEqual([])
    expect(await pendingAgentMails(db, task.id, 1)).toEqual([])
    const rows = await db.mailReservation.findMany({
      where: { taskId: task.id },
      orderBy: { id: 'asc' },
      select: { outcome: true, reason: true, closedAt: true, payload: true },
    })
    expect(rows.map((one) => [one.outcome, one.reason])).toEqual([
      ['done', 'sent'],
      ['failed', 'failed'],
      ['failed', 'failed'],
    ])
    expect(rows.every((one) => one.closedAt !== null)).toBe(true)
    // A letter that never left keeps none of its words; a sent one keeps them.
    expect(rows.map((one) => one.payload)).toEqual([letter, {}, {}])
    const refused = await reserveAgentMail(db, {
      workspaceId: workspace.id,
      taskId: task.id,
      turnNo: 2,
      letter,
    })
    expect(await closeAgentMail(db, refused.reservationId, 'refused', 'secret')).toBe(true)
    expect(
      (await db.mailReservation.findUniqueOrThrow({ where: { id: refused.reservationId } }))
        .payload,
    ).toEqual({})
  })

  it('sweeps the open letters of old passes of a chat with no turn running', async () => {
    const { user, workspace, chat } = await owner()
    const task = await chat()
    const now = new Date()
    const base = { workspaceId: workspace.id, taskId: task.id, userId: user.id }
    const old = await row({ ...base, createdAt: new Date(now.getTime() - 2 * 3600_000) })
    const recent = await row({ ...base, createdAt: now, turnNo: 1 })
    expect(await closeStaleAgentMails(db, new Date(now.getTime() - 3600_000))).toBe(1)
    const after = await db.mailReservation.findMany({
      where: { id: { in: [old.id, recent.id] } },
      select: { id: true, outcome: true },
    })
    expect(Object.fromEntries(after.map((one) => [one.id, one.outcome]))).toEqual({
      [old.id]: 'failed',
      [recent.id]: null,
    })
  })

  it('takes «Почта» as on by default and off when the workspace turned it off', async () => {
    const { workspace } = await owner()
    expect(await agentMailEnabled(db, workspace.id)).toBe(true)
    await db.workspaceBuiltinMcp.create({
      data: { workspaceId: workspace.id, server: 'mail', enabled: false },
    })
    expect(await agentMailEnabled(db, workspace.id)).toBe(false)
  })

  it('keeps the outcome and the reason in their shapes', async () => {
    const { user, workspace, chat } = await owner()
    const task = await chat()
    const open = await row({ workspaceId: workspace.id, taskId: task.id, userId: user.id })
    await expect(
      db.mailReservation.update({
        where: { id: open.id },
        data: { outcome: 'sent', reason: 'sent', closedAt: new Date() },
      }),
    ).rejects.toThrow()
    await expect(
      db.mailReservation.update({
        where: { id: open.id },
        data: { outcome: 'done', reason: 'Bad Reason', closedAt: new Date() },
      }),
    ).rejects.toThrow()
    await expect(
      db.mailReservation.update({ where: { id: open.id }, data: { outcome: 'done' } }),
    ).rejects.toThrow()
  })
})
