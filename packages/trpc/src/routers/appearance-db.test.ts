import { randomUUID } from 'node:crypto'

import {
  createPrismaClient,
  insertAppearanceImage,
  reserveAppearanceRequest,
  settleAppearanceChange,
  type PrismaClient,
  type User,
} from '@repo/db'
import { legalDocuments } from '@repo/domain'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { createCaller } from '../router.ts'
import type { Context } from '../trpc.ts'

// «Оформление» on PostgreSQL (docs/plan/109-appearance.md, §E.6): compare and set of the look,
// another person's picture and saved look, a saved look applied, and the card of a proposal — read,
// applied and reverted — all through the procedures a cabinet calls.

const databaseUrl = process.env.DATABASE_URL
const requiredConsents = legalDocuments.flatMap((document) =>
  document.required && document.consentType
    ? [{ documentType: document.consentType, documentVersion: document.version, granted: true }]
    : [],
)

describe.skipIf(!databaseUrl)('appearance on PostgreSQL', () => {
  let db: PrismaClient
  const users: string[] = []
  const workspaces: string[] = []

  beforeAll(() => {
    db = createPrismaClient({ databaseUrl: databaseUrl ?? '', log: [] })
  })
  afterEach(async () => {
    await db.task.deleteMany({ where: { workspaceId: { in: workspaces } } })
    await db.workspace.deleteMany({ where: { id: { in: workspaces } } })
    await db.userConsent.deleteMany({ where: { userId: { in: users } } })
    // The look, the saved looks, the pictures and the changes go with the user (ON DELETE CASCADE).
    await db.user.deleteMany({ where: { id: { in: users } } })
    users.length = 0
    workspaces.length = 0
  })
  afterAll(async () => {
    await db.$disconnect()
  })

  async function signedIn() {
    const user: User = await db.user.create({
      data: { name: 'Appearance test', email: `${randomUUID()}@appearance.example.ru` },
    })
    users.push(user.id)
    await db.userConsent.createMany({
      data: requiredConsents.map((consent) => ({
        ...consent,
        userId: user.id,
        source: 'sign_up' as const,
      })),
    })
    const now = new Date()
    const ctx: Context = {
      prisma: db,
      headers: new Headers(),
      user,
      session: {
        id: randomUUID(),
        userId: user.id,
        token: `appearance-${randomUUID()}`,
        expiresAt: new Date('2030-01-01'),
        createdAt: now,
        updatedAt: now,
      },
      billing: null,
    }
    return { user, caller: createCaller(ctx) }
  }

  const picture = (userId: string) =>
    insertAppearanceImage(db, {
      userId,
      id: randomUUID(),
      width: 1600,
      height: 900,
      bytes: 120_000,
      swatches: ['#335577', '#ddeeff'],
      average: '#556677',
      luminanceLow: 0.05,
      luminanceHigh: 0.9,
    })

  it('saves under compare and set and refuses another person’s picture', async () => {
    const { user, caller } = await signedIn()
    const other = await signedIn()
    expect(await caller.appearance.current()).toMatchObject({ version: 0, updatedBy: null })

    expect(
      await caller.appearance
        .save({ spec: { v: 1, scheme: 'DARK' as never }, expectedVersion: 0 })
        .catch((error: { code: string }) => error.code),
    ).toBe('BAD_REQUEST')
    await expect(
      caller.appearance.save({ spec: { v: 1, colors: { accent: '#AA55CC' } }, expectedVersion: 0 }),
    ).resolves.toEqual({ version: 1 })
    await expect(
      caller.appearance.save({ spec: { v: 1 }, expectedVersion: 0 }),
    ).rejects.toMatchObject({ code: 'CONFLICT', cause: { code: 'APPEARANCE_VERSION_CHANGED' } })

    const foreign = await picture(other.user.id)
    await expect(
      caller.appearance.save({
        spec: { v: 1, background: { kind: 'image', imageId: foreign.id } },
        expectedVersion: 1,
      }),
    ).rejects.toMatchObject({ cause: { code: 'APPEARANCE_IMAGE_NOT_FOUND' } })
    await expect(caller.appearance.images.remove({ id: foreign.id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
    expect(await other.caller.appearance.images.list()).toHaveLength(1)

    const own = await picture(user.id)
    await expect(
      caller.appearance.save({
        spec: { v: 1, background: { kind: 'image', imageId: own.id } },
        expectedVersion: 1,
      }),
    ).resolves.toEqual({ version: 2 })
    expect(await caller.appearance.current()).toMatchObject({
      version: 2,
      spec: { v: 1, background: { kind: 'image', imageId: own.id } },
      updatedBy: 'user',
    })
    await expect(caller.appearance.reset({ expectedVersion: 2 })).resolves.toEqual({ version: 3 })
    expect((await caller.appearance.current()).spec).toEqual({ v: 1 })
    await expect(caller.appearance.setAgentAccess({ allowed: false })).resolves.toEqual({
      allowed: false,
      version: 3,
    })
    expect(await caller.appearance.current()).toMatchObject({ version: 3, agentMayChange: false })
  })

  it('saves, applies, renames and removes a saved look of the user only', async () => {
    const { caller } = await signedIn()
    const other = await signedIn()
    const { id } = await caller.appearance.themes.save({
      name: '  Лес  ',
      spec: { v: 1, preset: 'forest' },
    })
    await expect(
      caller.appearance.themes.save({ name: 'Лес', spec: { v: 1 } }),
    ).rejects.toMatchObject({ cause: { code: 'APPEARANCE_THEME_NAME_TAKEN' } })
    await expect(
      other.caller.appearance.themes.applySaved({ id, expectedVersion: 0 }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(caller.appearance.themes.applySaved({ id, expectedVersion: 0 })).resolves.toEqual({
      version: 1,
    })
    expect(await caller.appearance.current()).toMatchObject({
      spec: { v: 1, preset: 'forest' },
      themeId: id,
    })
    await caller.appearance.themes.rename({ id, name: 'Хвоя' })
    expect(await caller.appearance.themes.list()).toEqual([
      expect.objectContaining({ id, name: 'Хвоя', spec: { v: 1, preset: 'forest' } }),
    ])
    await expect(other.caller.appearance.themes.remove({ id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
    await caller.appearance.themes.remove({ id })
    expect(await caller.appearance.themes.list()).toEqual([])
    // The look applied from it stays.
    expect(await caller.appearance.current()).toMatchObject({ version: 1, themeId: null })
  })

  it('reads a proposal with its preview, applies it and reverts it; another person sees none', async () => {
    const { user, caller } = await signedIn()
    const other = await signedIn()
    const workspace = await db.workspace.create({
      data: { name: 'Synthetic', dataClass: 'synthetic', createdById: user.id },
    })
    workspaces.push(workspace.id)
    const task = await db.task.create({
      data: { workspaceId: workspace.id, createdById: user.id },
      select: { id: true },
    })
    const { changeId } = await reserveAppearanceRequest(db, {
      taskId: task.id,
      turnNo: 1,
      userId: user.id,
      request: { kind: 'set', changes: { scheme: 'dark' } },
    })
    await db.$transaction((tx) =>
      settleAppearanceChange(tx, { taskId: task.id, turnNo: 1, asked: false }),
    )

    expect(await other.caller.appearance.changes({ ids: [changeId] })).toEqual([])
    const [card] = await caller.appearance.changes({ ids: [changeId, randomUUID()] })
    expect(card).toEqual({
      id: changeId,
      status: 'proposed',
      reason: 'not_asked',
      areas: ['scheme'],
      current: false,
      preview: { v: 1, scheme: 'dark' },
    })
    await expect(other.caller.appearance.applyProposal({ changeId })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })

    await expect(caller.appearance.applyProposal({ changeId })).resolves.toEqual({ version: 1 })
    await expect(caller.appearance.decline({ changeId })).rejects.toMatchObject({
      cause: { code: 'APPEARANCE_CHANGE_SETTLED' },
    })
    expect(await caller.appearance.changes({ ids: [changeId] })).toEqual([
      expect.objectContaining({ status: 'accepted', areas: ['scheme'], current: true }),
    ])

    await caller.appearance.save({ spec: { v: 1, scheme: 'light' }, expectedVersion: 1 })
    await expect(caller.appearance.revert({ changeId })).rejects.toMatchObject({
      code: 'CONFLICT',
      cause: { code: 'APPEARANCE_CHANGED_SINCE' },
    })
    await expect(caller.appearance.revert({ changeId, force: true })).resolves.toEqual({
      version: 3,
    })
    expect((await caller.appearance.current()).spec).toEqual({ v: 1 })
  })
})
