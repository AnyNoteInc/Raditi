import { randomUUID } from 'node:crypto'

import { createPrismaClient, reserveAgentMail, type PrismaClient } from '@repo/db'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { AgentMailChanges } from './agent-mail-changes.ts'

// The letters a turn reserved, sent at its end (docs/plan/107-agent-mail.md, Пч3–Пч8): the outbox
// row of `agent.letter` and the row of the chat in one transaction; a refusal told by its reason
// alone; a failed turn told. Rows of its own, removed at the end.

const databaseUrl = process.env.DATABASE_URL
const enabled = Boolean(databaseUrl && process.env.RADITI_GATEWAY_DB_TESTS === '1')
const SECRET = 'синтетическое-значение-клиента'
const refuses = (text: string) => (text.includes(SECRET) ? ('client_value' as const) : null)

describe.skipIf(!enabled)('the letters a turn reserved, with PostgreSQL', () => {
  let db: PrismaClient
  let workspaceId: string
  let userId: string

  beforeAll(async () => {
    db = createPrismaClient({ databaseUrl: databaseUrl ?? '', log: [] })
    workspaceId = (
      await db.workspace.create({ data: { name: 'Synthetic mail', dataClass: 'synthetic' } })
    ).id
    userId = (
      await db.user.create({
        data: { name: 'Автор', email: `author-${randomUUID()}@example.test`, emailVerified: true },
      })
    ).id
    await db.member.create({ data: { workspaceId, userId, role: 'owner' } })
  })
  afterAll(async () => {
    if (!db) return
    const letters = await db.mailReservation.findMany({
      where: { workspaceId },
      select: { id: true },
    })
    await db.outboxEvent.deleteMany({
      where: { dedupeKey: { in: letters.map((one) => `agent.letter:${one.id}`) } },
    })
    await db.mailReservation.deleteMany({ where: { workspaceId } })
    await db.taskEvent.deleteMany({ where: { task: { workspaceId } } })
    await db.task.deleteMany({ where: { workspaceId } })
    await db.workspaceBuiltinMcp.deleteMany({ where: { workspaceId } })
    await db.member.deleteMany({ where: { workspaceId } })
    await db.workspace.delete({ where: { id: workspaceId } })
    await db.user.delete({ where: { id: userId } })
    await db.$disconnect()
  })

  const changes = () =>
    new AgentMailChanges({
      db,
      appUrl: 'https://raditi.example',
      logger: { log: vi.fn(), warn: vi.fn() },
    })
  const chat = () =>
    db.task.create({ data: { workspaceId, createdById: userId }, select: { id: true } })
  const reserve = (taskId: string, body = 'Продажи выросли на 12%.', turnNo = 1) =>
    reserveAgentMail(db, {
      workspaceId,
      taskId,
      turnNo,
      letter: { subject: 'Сводка за неделю', body },
    })
  const rows = async (taskId: string) =>
    (
      await db.taskEvent.findMany({
        where: { taskId, type: { in: ['feed.mail_sent', 'feed.mail_left'] } },
        orderBy: { id: 'asc' },
        select: { type: true, payload: true },
      })
    ).map((row) => [row.type, row.payload])

  it('sends a letter through the outbox and tells it in the chat, once', async () => {
    const task = await chat()
    const { reservationId } = await reserve(task.id)
    await changes().apply(task.id, 1, refuses)
    await changes().apply(task.id, 1, refuses)
    const outbox = await db.outboxEvent.findMany({
      where: { dedupeKey: `agent.letter:${reservationId}` },
      select: { topic: true, type: true, payload: true },
    })
    expect(outbox).toEqual([
      {
        topic: 'notifications',
        type: 'agent.letter',
        payload: {
          to: expect.stringMatching(/@example\.test$/u),
          subject: 'Сводка за неделю',
          body: 'Продажи выросли на 12%.',
          chatUrl: `https://raditi.example/chats/${task.id}`,
          settingsUrl: 'https://raditi.example/settings/builtin-mcp',
        },
      },
    ])
    expect(await rows(task.id)).toEqual([
      [
        'feed.mail_sent',
        {
          v: 1,
          reservedId: reservationId,
          subject: 'Сводка за неделю',
          preview: 'Продажи выросли на 12%.',
        },
      ],
    ])
    expect(
      await db.mailReservation.findUniqueOrThrow({
        where: { id: reservationId },
        select: { outcome: true, reason: true },
      }),
    ).toEqual({ outcome: 'done', reason: 'sent' })
  })

  it('refuses a letter with a value of the client, and tells no word of it', async () => {
    const task = await chat()
    const { reservationId } = await reserve(task.id, `Доступ к сайту: ${SECRET}`)
    await changes().apply(task.id, 1, refuses)
    expect(
      await db.outboxEvent.count({ where: { dedupeKey: `agent.letter:${reservationId}` } }),
    ).toBe(0)
    expect(await rows(task.id)).toEqual([['feed.mail_left', { v: 1, reason: 'secret' }]])
  })

  it('closes the letters of a failed turn unsent, and tells each', async () => {
    const task = await chat()
    await reserve(task.id, 'Первое', 2)
    await reserve(task.id, 'Второе', 2)
    await changes().fail(task.id, 2)
    expect(await rows(task.id)).toEqual([
      ['feed.mail_left', { v: 1, reason: 'failed' }],
      ['feed.mail_left', { v: 1, reason: 'failed' }],
    ])
    expect(await db.mailReservation.count({ where: { taskId: task.id, outcome: null } })).toBe(0)
  })

  it('refuses when the workspace turned «Почта» off', async () => {
    const task = await chat()
    await reserve(task.id)
    await db.workspaceBuiltinMcp.create({ data: { workspaceId, server: 'mail', enabled: false } })
    await changes().apply(task.id, 1, refuses)
    expect(await rows(task.id)).toEqual([['feed.mail_left', { v: 1, reason: 'off' }]])
    await db.workspaceBuiltinMcp.deleteMany({ where: { workspaceId } })
  })
})
