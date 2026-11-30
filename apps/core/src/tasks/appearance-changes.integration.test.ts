import { randomUUID } from 'node:crypto'

import {
  createPrismaClient,
  insertAppearanceImage,
  reserveAppearanceRequest,
  setAppearanceAgentAccess,
  type PrismaClient,
} from '@repo/db'
import { feedAppearanceChangePayloadSchema, type AppearanceRequest } from '@repo/domain'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { AppearanceChanges } from './appearance-changes.ts'

// The look of the cabinet a turn asked for, settled at the end of its pass
// (docs/plan/109-appearance.md, §C.3, steps 2–6, §C.4, §E.9): applied when the author asked in the
// pass, proposed otherwise, left for another person, the agent switched off, a look that does not
// pass, a picture removed, or a pass that broke off — with one card each, written with the row.
// Rows of its own, removed at the end.

const databaseUrl = process.env.DATABASE_URL
const enabled = Boolean(databaseUrl && process.env.RADITI_GATEWAY_DB_TESTS === '1')
const quiet = { log: vi.fn(), warn: vi.fn() }

const accent: AppearanceRequest = { kind: 'set', changes: { colors: { accent: '#2f8f5b' } } }
const dark: AppearanceRequest = { kind: 'set', changes: { scheme: 'dark' } }
const aurora: AppearanceRequest = {
  kind: 'set',
  changes: { background: { kind: 'motion', preset: 'aurora' } },
}

describe.skipIf(!enabled)('the look of a pass with PostgreSQL (plan 109, 109.10)', () => {
  let db: PrismaClient
  let workspaceId: string
  let author: string
  let other: string
  let changes: AppearanceChanges

  beforeAll(async () => {
    db = createPrismaClient({ databaseUrl: databaseUrl ?? '', log: [] })
    const user = (name: string) =>
      db.user.create({ data: { name, email: `appearance-${randomUUID()}@example.test` } })
    author = (await user('Автор')).id
    other = (await user('Другой')).id
    workspaceId = (
      await db.workspace.create({ data: { name: 'Synthetic appearance', dataClass: 'synthetic' } })
    ).id
    await db.member.create({ data: { workspaceId, userId: author, role: 'owner' } })
    await db.member.create({ data: { workspaceId, userId: other, role: 'member' } })
    changes = new AppearanceChanges({ db, logger: quiet })
  })
  afterAll(async () => {
    if (!db) return
    await db.taskEvent.deleteMany({ where: { task: { workspaceId } } })
    await db.appearanceChange.deleteMany({ where: { task: { workspaceId } } })
    await db.task.deleteMany({ where: { workspaceId } })
    await db.member.deleteMany({ where: { workspaceId } })
    await db.workspace.delete({ where: { id: workspaceId } })
    for (const id of [author, other]) {
      await db.appearanceImage.deleteMany({ where: { userId: id } })
      await db.userAppearance.deleteMany({ where: { userId: id } })
      await db.user.delete({ where: { id } })
    }
    await db.$disconnect()
  })

  const chat = (createdById = author) =>
    db.task.create({ data: { workspaceId, createdById }, select: { id: true } })
  const reserve = (taskId: string, request: AppearanceRequest, userId = author, turnNo = 1) =>
    reserveAppearanceRequest(db, { taskId, turnNo, userId, request })
  const cards = async (taskId: string) =>
    (
      await db.taskEvent.findMany({
        where: { taskId, type: 'feed.appearance_change' },
        orderBy: { id: 'asc' },
        select: { payload: true, clientVisible: true },
      })
    ).map((row) => {
      expect(row.clientVisible).toBe(true)
      return feedAppearanceChangePayloadSchema.parse(row.payload)
    })
  const change = (taskId: string, turnNo = 1) =>
    db.appearanceChange.findUniqueOrThrow({ where: { taskId_turnNo: { taskId, turnNo } } })
  const look = (userId = author) => db.userAppearance.findUnique({ where: { userId } })
  const reset = async (userId = author) => {
    await db.userAppearance.deleteMany({ where: { userId } })
  }
  const picture = async (userId = author) => {
    const id = randomUUID()
    await insertAppearanceImage(db, {
      userId,
      id,
      width: 1920,
      height: 1080,
      bytes: 200_000,
      swatches: ['#1d3557', '#e63946', '#f1faee'],
      average: '#456789',
      luminanceLow: 0.1,
      luminanceHigh: 0.8,
    })
    return id
  }

  it('applies the change at once when the author asked, with one card from the resolver', async () => {
    await reset()
    const task = await chat()
    await reserve(task.id, dark)
    await changes.apply(task.id, 1, { asked: true })
    const row = await change(task.id)
    expect(row).toMatchObject({
      status: 'applied',
      reason: null,
      beforeVersion: 0,
      afterVersion: 1,
    })
    expect(row.settledAt).not.toBeNull()
    expect(await look()).toMatchObject({
      version: 1,
      updatedBy: 'agent',
      spec: { v: 1, scheme: 'dark' },
    })
    const [card, ...more] = await cards(task.id)
    expect(more).toEqual([])
    expect(card).toMatchObject({
      v: 1,
      changeId: row.id,
      outcome: 'applied',
      areas: ['scheme'],
      preset: null,
      scheme: 'dark',
      background: { kind: 'solid' },
    })
    expect(card!.reason).toBeUndefined()
    expect(card!.swatches?.light).toHaveLength(4)
    expect(card!.swatches?.dark).toHaveLength(4)
    for (const hex of [...card!.swatches!.light, ...card!.swatches!.dark])
      expect(hex).toMatch(/^#[0-9a-f]{6}$/)
    // Settled once: a second end of the same pass finds nothing reserved and tells nothing.
    await changes.apply(task.id, 1, { asked: true })
    expect(await cards(task.id)).toHaveLength(1)
    expect(await look()).toMatchObject({ version: 1 })
  })

  it('folds three requests of one turn into one change and one card', async () => {
    await reset()
    const task = await chat()
    for (const request of [accent, dark, aurora]) await reserve(task.id, request)
    await changes.apply(task.id, 1, { asked: true })
    expect(await change(task.id)).toMatchObject({ status: 'applied', afterVersion: 1 })
    const saved = await look()
    expect(saved?.spec).toMatchObject({
      scheme: 'dark',
      colors: { accent: '#2f8f5b' },
      background: { kind: 'motion', preset: 'aurora' },
    })
    const all = await cards(task.id)
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({
      outcome: 'applied',
      areas: ['scheme', 'colors', 'background'],
      scheme: 'dark',
      background: { kind: 'motion', preset: 'aurora' },
    })
  })

  it('only proposes when the author did not ask in the pass: the look stays', async () => {
    await reset()
    const task = await chat()
    await reserve(task.id, accent)
    await changes.apply(task.id, 1, { asked: false })
    const row = await change(task.id)
    expect(row).toMatchObject({ status: 'proposed', reason: 'not_asked', beforeVersion: 0 })
    expect(row.afterSpec).toMatchObject({ colors: { accent: '#2f8f5b' } })
    expect(await look()).toBeNull()
    expect(await cards(task.id)).toEqual([
      expect.objectContaining({
        changeId: row.id,
        outcome: 'proposed',
        reason: 'not_asked',
        areas: ['colors'],
        swatches: expect.objectContaining({ light: expect.any(Array) }),
      }),
    ])
  })

  it('leaves the change of another person than the author of the chat (other_person)', async () => {
    await reset(other)
    const task = await chat()
    // mcp reserved it for someone else: core checks the author again.
    await reserve(task.id, accent, other)
    await changes.apply(task.id, 1, { asked: true })
    expect(await change(task.id)).toMatchObject({ status: 'left', reason: 'other_person' })
    expect(await look(other)).toBeNull()
    expect(await cards(task.id)).toEqual([
      expect.objectContaining({
        outcome: 'left',
        reason: 'other_person',
        areas: [],
        swatches: null,
        background: null,
      }),
    ])
  })

  it('leaves the change when the author switched the agent off (off), asked or not', async () => {
    for (const asked of [true, false]) {
      await reset()
      await setAppearanceAgentAccess(db, { userId: author, allowed: false })
      const before = await look()
      const task = await chat()
      await reserve(task.id, accent)
      await changes.apply(task.id, 1, { asked })
      expect(await change(task.id), String(asked)).toMatchObject({ status: 'left', reason: 'off' })
      expect((await look())?.version, String(asked)).toBe(before?.version)
      expect((await cards(task.id))[0], String(asked)).toMatchObject({
        outcome: 'left',
        reason: 'off',
      })
    }
    await reset()
  })

  it('applies a picture of the author, and leaves one removed before the end (image_gone)', async () => {
    await reset()
    const own = await picture()
    const kept = await chat()
    await reserve(kept.id, {
      kind: 'set',
      changes: { background: { kind: 'image', imageId: own } },
    })
    await changes.apply(kept.id, 1, { asked: true })
    expect(await change(kept.id)).toMatchObject({ status: 'applied' })
    expect((await cards(kept.id))[0]).toMatchObject({
      outcome: 'applied',
      background: { kind: 'image' },
    })

    await reset()
    const gone = await picture()
    const task = await chat()
    await reserve(task.id, {
      kind: 'set',
      changes: { background: { kind: 'image', imageId: gone } },
    })
    await db.appearanceImage.delete({ where: { id: gone } })
    await changes.apply(task.id, 1, { asked: true })
    expect(await change(task.id)).toMatchObject({ status: 'left', reason: 'image_gone' })
    expect(await look()).toBeNull()
    expect((await cards(task.id))[0]).toMatchObject({ outcome: 'left', reason: 'image_gone' })

    // A picture of someone else is never one of the author's.
    const foreign = await picture(other)
    const stolen = await chat()
    await reserve(stolen.id, {
      kind: 'set',
      changes: { background: { kind: 'image', imageId: foreign } },
    })
    await changes.apply(stolen.id, 1, { asked: true })
    expect(await change(stolen.id)).toMatchObject({ status: 'left', reason: 'image_gone' })
  })

  it('leaves requests that no longer pass the schema (invalid)', async () => {
    await reset()
    const task = await chat()
    await db.appearanceChange.create({
      data: {
        id: randomUUID(),
        userId: author,
        taskId: task.id,
        turnNo: 1,
        requests: [{ kind: 'set', changes: { colors: { accent: 'red' } } }],
      },
    })
    await changes.apply(task.id, 1, { asked: true })
    expect(await change(task.id)).toMatchObject({ status: 'left', reason: 'invalid' })
    expect(await look()).toBeNull()
    expect((await cards(task.id))[0]).toMatchObject({ outcome: 'left', reason: 'invalid' })
  })

  it('applies nothing of a pass that failed or was cancelled, and says so (failed)', async () => {
    await reset()
    const task = await chat()
    await reserve(task.id, dark)
    await changes.fail(task.id, 1)
    expect(await change(task.id)).toMatchObject({ status: 'left', reason: 'failed' })
    expect(await look()).toBeNull()
    expect(await cards(task.id)).toEqual([
      expect.objectContaining({ outcome: 'left', reason: 'failed', areas: [], swatches: null }),
    ])
    // The end of the pass coming after finds nothing to apply.
    await changes.apply(task.id, 1, { asked: true })
    expect(await look()).toBeNull()
    expect(await cards(task.id)).toHaveLength(1)
    // A pass that reserved nothing tells nothing.
    const quietChat = await chat()
    await changes.fail(quietChat.id, 1)
    await changes.apply(quietChat.id, 1, { asked: true })
    expect(await cards(quietChat.id)).toEqual([])
  })

  it('settles each turn on its own: the version grows over the version of the turn before', async () => {
    await reset()
    const task = await chat()
    await reserve(task.id, dark, author, 1)
    await changes.apply(task.id, 1, { asked: true })
    await reserve(task.id, accent, author, 2)
    await changes.apply(task.id, 2, { asked: true })
    expect(await change(task.id, 2)).toMatchObject({ beforeVersion: 1, afterVersion: 2 })
    expect(await look()).toMatchObject({
      version: 2,
      spec: { v: 1, scheme: 'dark', colors: { accent: '#2f8f5b' } },
    })
  })

  it('sweeps changes no end of a turn reached, without a card', async () => {
    await reset()
    const task = await chat()
    await reserve(task.id, dark)
    const fresh = await chat()
    await reserve(fresh.id, dark)
    await db.appearanceChange.update({
      where: { taskId_turnNo: { taskId: task.id, turnNo: 1 } },
      data: { createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000) },
    })
    const swept = await changes.sweep(new Date(Date.now() - 2 * 60 * 60 * 1000))
    expect(swept).toBeGreaterThanOrEqual(1)
    expect(await change(task.id)).toMatchObject({ status: 'left', reason: 'failed' })
    expect(await change(fresh.id)).toMatchObject({ status: 'reserved' })
    expect(await cards(task.id)).toEqual([])
    expect(await look()).toBeNull()
  })

  it('never throws: a database that refuses is logged', async () => {
    const broken = new AppearanceChanges({
      db: {
        $transaction: () => Promise.reject(new Error('down')),
        taskTurn: { findFirst: () => Promise.reject(new Error('down')) },
        appearanceChange: { findMany: () => Promise.reject(new Error('down')) },
      } as unknown as PrismaClient,
      logger: quiet,
    })
    await expect(broken.apply(randomUUID(), 1, { asked: true })).resolves.toBeUndefined()
    await expect(broken.fail(randomUUID(), 1)).resolves.toBeUndefined()
    await expect(broken.sweep(new Date())).resolves.toBe(0)
  })
})
