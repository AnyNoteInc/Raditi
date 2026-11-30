import { randomUUID } from 'node:crypto'

import { isDomainError, type AppearanceRequest } from '@repo/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  createMigratedSchema,
  schemaClient,
  type MigratedSchema,
} from '../prisma/migrated-schema.ts'
import {
  appearanceChangesOf,
  appearanceImageKey,
  appearanceImageOwned,
  appearanceImagesOf,
  appearanceThemeOf,
  appearanceThemesOf,
  decideAppearanceProposal,
  failAppearanceChange,
  insertAppearanceImage,
  removeAppearanceImage,
  removeAppearanceTheme,
  renameAppearanceTheme,
  reserveAppearanceRequest,
  revertAppearanceChange,
  saveAppearanceTheme,
  saveUserAppearance,
  setAppearanceAgentAccess,
  settleAppearanceChange,
  sweepReservedAppearanceChanges,
  userAppearanceOf,
} from './appearance.ts'
import type { PrismaClient } from './generated/prisma/client.ts'
import { uuidv7 } from './uuidv7.ts'

const databaseUrl = process.env.DATABASE_URL

async function codeOf(act: () => Promise<unknown>): Promise<string | null> {
  try {
    await act()
    return null
  } catch (error) {
    return isDomainError(error) ? error.code : String(error)
  }
}

/** The SQLSTATE of a refused statement: 23514 — a CHECK. */
async function sqlStateOf(act: () => Promise<unknown>): Promise<string | null> {
  try {
    await act()
    return null
  } catch (error) {
    const text = String((error as { message?: string }).message ?? error)
    if (/unique constraint|23505|P2002/i.test(text)) return '23505'
    if (/check constraint|23514/i.test(text)) return '23514'
    return text
  }
}

const accent: AppearanceRequest = { kind: 'set', changes: { colors: { accent: '#2f6feb' } } }
const gap: AppearanceRequest = { kind: 'set', changes: { frame: { gap: 32 } } }

describe.skipIf(!databaseUrl)('PostgreSQL: the look of the cabinet (plan 109)', () => {
  let schema: MigratedSchema
  let db: PrismaClient

  beforeAll(async () => {
    schema = await createMigratedSchema(databaseUrl ?? '', 'appearance')
    await schema.migrate()
    db = schemaClient(databaseUrl ?? '', schema)
  }, 60_000)
  afterAll(async () => {
    await db?.$disconnect()
    await schema?.drop()
  })

  async function owner() {
    const user = await db.user.create({
      data: { name: 'Synthetic', email: `${randomUUID()}@example.test` },
    })
    const workspace = await db.workspace.create({
      data: { name: 'Synthetic', dataClass: 'synthetic', createdById: user.id },
    })
    const chat = (createdById: string | null = user.id) =>
      db.task.create({ data: { workspaceId: workspace.id, createdById }, select: { id: true } })
    return { user, workspace, chat }
  }

  const image = (userId: string, id = uuidv7()) =>
    insertAppearanceImage(db, {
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

  const settle = (taskId: string, asked: boolean, turnNo = 1) =>
    db.$transaction((tx) => settleAppearanceChange(tx, { taskId, turnNo, asked }))

  it('reads the default without a row and saves under compare and set', async () => {
    const { user } = await owner()
    expect(await userAppearanceOf(db, user.id)).toMatchObject({
      spec: { v: 1 },
      version: 0,
      agentMayChange: true,
      storedInvalid: false,
    })
    expect(
      await codeOf(() =>
        saveUserAppearance(db, { userId: user.id, spec: { v: 1 }, expectedVersion: 1, by: 'user' }),
      ),
    ).toBe('APPEARANCE_VERSION_CHANGED')
    const first = await saveUserAppearance(db, {
      userId: user.id,
      spec: { v: 1, scheme: 'dark' },
      expectedVersion: 0,
      by: 'user',
    })
    expect(first).toMatchObject({ version: 1, spec: { v: 1, scheme: 'dark' }, updatedBy: 'user' })
    // Two windows that read version 1: one wins.
    const results = await Promise.allSettled([
      saveUserAppearance(db, { userId: user.id, spec: { v: 1 }, expectedVersion: 1, by: 'user' }),
      saveUserAppearance(db, { userId: user.id, spec: { v: 1 }, expectedVersion: 1, by: 'user' }),
    ])
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const refused = results.find((result) => result.status === 'rejected')
    expect(isDomainError(refused?.reason) && refused.reason.code).toBe('APPEARANCE_VERSION_CHANGED')
    expect((await userAppearanceOf(db, user.id)).version).toBe(2)
    expect(
      await codeOf(() =>
        saveUserAppearance(db, {
          userId: user.id,
          spec: { v: 1, unknown: true },
          expectedVersion: 2,
          by: 'user',
        }),
      ),
    ).toBe('APPEARANCE_INVALID')
  })

  it('keeps the agent access apart from the version, and reads a bad row as the default', async () => {
    const { user } = await owner()
    expect(await setAppearanceAgentAccess(db, { userId: user.id, allowed: false })).toMatchObject({
      agentMayChange: false,
      version: 1,
    })
    await saveUserAppearance(db, {
      userId: user.id,
      spec: { v: 1 },
      expectedVersion: 1,
      by: 'user',
    })
    expect(await setAppearanceAgentAccess(db, { userId: user.id, allowed: true })).toMatchObject({
      agentMayChange: true,
      version: 2,
    })
    await db.userAppearance.update({ where: { userId: user.id }, data: { spec: { v: 2 } } })
    expect(await userAppearanceOf(db, user.id)).toMatchObject({
      spec: { v: 1 },
      storedInvalid: true,
    })
  })

  it('refuses rows the CHECKs do not take', async () => {
    const { user, chat } = await owner()
    const task = await chat()
    expect(
      await sqlStateOf(() => db.userAppearance.create({ data: { userId: user.id, version: 0 } })),
    ).toBe('23514')
    expect(
      await sqlStateOf(() =>
        db.userAppearance.create({ data: { userId: user.id, updatedBy: 'robot' } }),
      ),
    ).toBe('23514')
    expect(
      await sqlStateOf(() =>
        db.userAppearance.create({
          data: { userId: user.id, spec: { v: 1, pad: 'x'.repeat(9000) } },
        }),
      ),
    ).toBe('23514')
    expect(
      await sqlStateOf(() =>
        db.appearanceTheme.create({
          data: { id: uuidv7(), userId: user.id, name: '   ', spec: { v: 1 } },
        }),
      ),
    ).toBe('23514')
    const imageRow = (fields: Record<string, unknown>) => {
      const id = uuidv7()
      return db.appearanceImage.create({
        data: {
          id,
          userId: user.id,
          storageKey: appearanceImageKey(user.id, id),
          width: 10,
          height: 10,
          bytes: 10,
          average: '#000000',
          luminanceLow: 0.2,
          luminanceHigh: 0.4,
          ...fields,
        },
      })
    }
    expect(await sqlStateOf(() => imageRow({ storageKey: 'avatars/x.webp' }))).toBe('23514')
    expect(await sqlStateOf(() => imageRow({ width: 4000 }))).toBe('23514')
    expect(await sqlStateOf(() => imageRow({ average: '#FFFFFF' }))).toBe('23514')
    expect(await sqlStateOf(() => imageRow({ luminanceHigh: 0.1 }))).toBe('23514')
    expect(
      await sqlStateOf(() => imageRow({ swatches: Array.from({ length: 7 }, () => '#000000') })),
    ).toBe('23514')
    const change = (fields: Record<string, unknown>) =>
      db.appearanceChange.create({
        data: {
          id: uuidv7(),
          userId: user.id,
          taskId: task.id,
          turnNo: 1,
          requests: [accent],
          ...fields,
        },
      })
    expect(await sqlStateOf(() => change({ requests: [] }))).toBe('23514')
    expect(await sqlStateOf(() => change({ requests: Array(6).fill(accent) }))).toBe('23514')
    expect(await sqlStateOf(() => change({ status: 'done' }))).toBe('23514')
    expect(await sqlStateOf(() => change({ reason: 'whim' }))).toBe('23514')
    expect(await sqlStateOf(() => change({ turnNo: 0 }))).toBe('23514')
    // Settled exactly when not reserved.
    expect(await sqlStateOf(() => change({ status: 'applied' }))).toBe('23514')
    expect(await sqlStateOf(() => change({ settledAt: new Date() }))).toBe('23514')
    await change({})
    expect(await sqlStateOf(() => change({}))).toBe('23505')
    await db.appearanceChange.deleteMany({ where: { taskId: task.id } })
  })

  it('keeps at most 24 saved looks with unique names', async () => {
    const { user } = await owner()
    const saved = await saveAppearanceTheme(db, {
      userId: user.id,
      name: '  Кофейня  ',
      spec: { v: 1, preset: 'forest' },
    })
    expect(saved).toMatchObject({ name: 'Кофейня', spec: { v: 1, preset: 'forest' } })
    expect(
      await codeOf(() =>
        saveAppearanceTheme(db, { userId: user.id, name: 'Кофейня', spec: { v: 1 } }),
      ),
    ).toBe('APPEARANCE_THEME_NAME_TAKEN')
    expect(
      await codeOf(() => saveAppearanceTheme(db, { userId: user.id, name: ' ', spec: { v: 1 } })),
    ).toBe('APPEARANCE_INVALID')
    await Promise.all(
      Array.from({ length: 23 }, (_, index) =>
        saveAppearanceTheme(db, { userId: user.id, name: `Тема ${index}`, spec: { v: 1 } }),
      ),
    )
    expect(
      await codeOf(() => saveAppearanceTheme(db, { userId: user.id, name: 'Ещё', spec: { v: 1 } })),
    ).toBe('APPEARANCE_THEMES_LIMIT')
    expect(await appearanceThemesOf(db, user.id)).toHaveLength(24)
    expect(
      await codeOf(() =>
        renameAppearanceTheme(db, { userId: user.id, themeId: saved.id, name: 'Тема 3' }),
      ),
    ).toBe('APPEARANCE_THEME_NAME_TAKEN')
    expect(
      await renameAppearanceTheme(db, { userId: user.id, themeId: saved.id, name: 'Пекарня' }),
    ).toMatchObject({ name: 'Пекарня' })

    // Applied from a saved look; removing it keeps the look.
    const other = await owner()
    expect(
      await codeOf(() =>
        saveUserAppearance(db, {
          userId: other.user.id,
          spec: { v: 1 },
          expectedVersion: 0,
          by: 'user',
          themeId: saved.id,
        }),
      ),
    ).toBe('APPEARANCE_THEME_NOT_FOUND')
    expect(await appearanceThemeOf(db, { userId: other.user.id, themeId: saved.id })).toBeNull()
    await saveUserAppearance(db, {
      userId: user.id,
      spec: saved.spec,
      expectedVersion: 0,
      by: 'user',
      themeId: saved.id,
    })
    expect(
      await codeOf(() => removeAppearanceTheme(db, { userId: other.user.id, themeId: saved.id })),
    ).toBe('APPEARANCE_THEME_NOT_FOUND')
    await removeAppearanceTheme(db, { userId: user.id, themeId: saved.id })
    expect(await userAppearanceOf(db, user.id)).toMatchObject({
      themeId: null,
      spec: { v: 1, preset: 'forest' },
    })
  })

  it('keeps at most 12 pictures, each the uploader’s own', async () => {
    const { user } = await owner()
    const other = await owner()
    const first = await image(user.id)
    expect(first.storageKey).toBe(`appearance/${user.id}/${first.id}.webp`)
    expect(first.swatches).toEqual(['#1d3557', '#e63946', '#f1faee'])
    await Promise.all(Array.from({ length: 11 }, () => image(user.id)))
    expect(await codeOf(() => image(user.id))).toBe('APPEARANCE_IMAGES_LIMIT')
    expect(await appearanceImagesOf(db, user.id)).toHaveLength(12)
    expect(await appearanceImageOwned(db, { userId: other.user.id, imageId: first.id })).toBeNull()
    expect(
      await codeOf(() =>
        saveUserAppearance(db, {
          userId: other.user.id,
          spec: { v: 1, background: { kind: 'image', imageId: first.id } },
          expectedVersion: 0,
          by: 'user',
        }),
      ),
    ).toBe('APPEARANCE_IMAGE_NOT_FOUND')
    await saveUserAppearance(db, {
      userId: user.id,
      spec: { v: 1, background: { kind: 'image', imageId: first.id } },
      expectedVersion: 0,
      by: 'user',
    })
    expect(await removeAppearanceImage(db, { userId: other.user.id, imageId: first.id })).toBeNull()
    expect(await removeAppearanceImage(db, { userId: user.id, imageId: first.id })).toEqual({
      storageKey: first.storageKey,
    })
    expect(await appearanceImagesOf(db, user.id)).toHaveLength(11)
    // An id that is not a uuid is simply not there, never an error of the uuid column.
    expect(await appearanceImageOwned(db, { userId: user.id, imageId: 'x' })).toBeNull()
    expect(await removeAppearanceImage(db, { userId: user.id, imageId: '1; --' })).toBeNull()
    expect(
      await codeOf(() => removeAppearanceTheme(db, { userId: user.id, themeId: 'nope' })),
    ).toBe('APPEARANCE_THEME_NOT_FOUND')
    expect(await appearanceChangesOf(db, { userId: user.id, ids: ['nope'] })).toEqual([])
    expect(
      await codeOf(() => revertAppearanceChange(db, { userId: user.id, changeId: 'nope' })),
    ).toBe('APPEARANCE_CHANGE_NOT_FOUND')
    expect(
      await codeOf(() =>
        insertAppearanceImage(db, {
          userId: user.id,
          id: uuidv7().toUpperCase(),
          width: 10,
          height: 10,
          bytes: 10,
          swatches: [],
          average: '#000000',
          luminanceLow: 0,
          luminanceHigh: 1,
        }),
      ),
    ).toBe('APPEARANCE_INVALID')
  })

  it('reserves one row a turn with at most 5 requests', async () => {
    const { user, chat } = await owner()
    const task = await chat()
    const reserve = (request: AppearanceRequest, turnNo = 1) =>
      reserveAppearanceRequest(db, { taskId: task.id, turnNo, userId: user.id, request })
    const results = await Promise.all([reserve(accent), reserve(gap), reserve({ kind: 'reset' })])
    expect(new Set(results.map((result) => result.changeId)).size).toBe(1)
    expect(results.map((result) => result.count).sort()).toEqual([1, 2, 3])
    await reserve(accent)
    await reserve(gap)
    expect(await codeOf(() => reserve(accent))).toBe('APPEARANCE_TURN_LIMIT')
    const other = await reserve(accent, 2)
    expect(other.changeId).not.toBe(results[0]?.changeId)
    expect(await db.appearanceChange.count({ where: { taskId: task.id } })).toBe(2)
    expect(
      await codeOf(() =>
        reserve({ kind: 'set', changes: { colors: { accent: 'red' } } } as AppearanceRequest, 3),
      ),
    ).toBe('APPEARANCE_INVALID')
  })

  it('never adds a request to a change the end of its pass settles meanwhile', async () => {
    const { user, chat } = await owner()
    const task = await chat()
    const reserve = (request: AppearanceRequest) =>
      reserveAppearanceRequest(db, { taskId: task.id, turnNo: 1, userId: user.id, request })
    await reserve(accent)

    // The end of the pass holds its transaction open while a late request comes.
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    let started!: () => void
    const settling = new Promise<void>((resolve) => (started = resolve))
    const settled = db.$transaction(
      async (tx) => {
        const done = await settleAppearanceChange(tx, { taskId: task.id, turnNo: 1, asked: true })
        started()
        await gate
        return done
      },
      { timeout: 20_000 },
    )
    await settling
    const late = codeOf(() => reserve(gap))
    await new Promise((resolve) => setTimeout(resolve, 300))
    release()
    expect(await settled).toMatchObject({ outcome: 'applied' })
    expect(await late).toBe('APPEARANCE_CHANGE_SETTLED')
    expect(
      await db.appearanceChange.findFirstOrThrow({ where: { taskId: task.id, turnNo: 1 } }),
    ).toMatchObject({ status: 'applied', requests: [accent] })

    // The same against a failure of the turn: whichever comes first, the request is either in the
    // row the failure left or refused.
    await reserveAppearanceRequest(db, {
      taskId: task.id,
      turnNo: 2,
      userId: user.id,
      request: accent,
    })
    const [left, refused] = await Promise.all([
      failAppearanceChange(db, { taskId: task.id, turnNo: 2 }),
      codeOf(() =>
        reserveAppearanceRequest(db, { taskId: task.id, turnNo: 2, userId: user.id, request: gap }),
      ),
    ])
    const row = await db.appearanceChange.findFirstOrThrow({
      where: { taskId: task.id, turnNo: 2 },
    })
    expect(left).toMatchObject({ userId: user.id })
    expect(row.requests).toEqual(refused === null ? [accent, gap] : [accent])
    if (refused !== null) expect(refused).toBe('APPEARANCE_CHANGE_SETTLED')
    expect(row.status).toBe('left')
  })

  it('refuses a first request after the pass of its turn is over', async () => {
    const { user, chat } = await owner()
    const task = await chat()
    const assignment = await db.turnAssignment.create({
      data: {
        taskId: task.id,
        siteId: task.id,
        sessionId: task.id,
        turnNo: 1,
        executor: 'local',
        plan: {},
        firstEpoch: 1,
        leaseEpoch: 1,
        deadlineAt: new Date(Date.now() + 60_000),
      },
    })
    const reserve = () =>
      reserveAppearanceRequest(db, { taskId: task.id, turnNo: 1, userId: user.id, request: accent })
    // Still running: reserved.
    expect(await reserve()).toMatchObject({ count: 1 })
    await db.appearanceChange.deleteMany({ where: { taskId: task.id } })
    await db.turnAssignment.update({
      where: { id: assignment.id },
      data: { finishedAt: new Date(), outcome: 'completed' },
    })
    expect(await codeOf(reserve)).toBe('APPEARANCE_CHANGE_SETTLED')
    expect(await db.appearanceChange.count({ where: { taskId: task.id } })).toBe(0)
    await db.turnAssignment.deleteMany({ where: { taskId: task.id } })
  })

  it('makes the background solid when its picture is removed, and on a revert past it', async () => {
    const { user, chat } = await owner()
    const picture = await image(user.id)
    const kept = await image(user.id)
    const onPicture = { v: 1, background: { kind: 'image', imageId: picture.id } } as const
    await saveUserAppearance(db, {
      userId: user.id,
      spec: onPicture,
      expectedVersion: 0,
      by: 'user',
    })

    // Another picture: the look stays.
    await removeAppearanceImage(db, { userId: user.id, imageId: kept.id })
    expect((await userAppearanceOf(db, user.id)).version).toBe(1)

    // An agent's change applied over the look on the picture, then the picture removed.
    const { id } = await chat()
    await reserveAppearanceRequest(db, { taskId: id, turnNo: 1, userId: user.id, request: accent })
    const applied = (await settle(id, true))!.changeId
    expect(await removeAppearanceImage(db, { userId: user.id, imageId: picture.id })).toEqual({
      storageKey: picture.storageKey,
    })
    const after = await userAppearanceOf(db, user.id)
    expect(after).toMatchObject({
      version: 3,
      updatedBy: 'user',
      spec: { v: 1, colors: { accent: '#2f6feb' }, background: { kind: 'solid' } },
    })
    // Later saves keep working.
    expect(
      await saveUserAppearance(db, {
        userId: user.id,
        spec: after.spec,
        expectedVersion: 3,
        by: 'user',
      }),
    ).toMatchObject({ version: 4 })

    // Reverting to the look before the change: its picture is gone, the background is solid.
    expect(
      await revertAppearanceChange(db, { userId: user.id, changeId: applied, force: true }),
    ).toMatchObject({ version: 5, spec: { v: 1, background: { kind: 'solid' } } })
  })

  it('applies when asked, proposes otherwise, and leaves with a reason', async () => {
    const { user, chat } = await owner()
    const reserved = async (
      turnNo: number,
      request: AppearanceRequest = accent,
      taskId?: string,
    ) => {
      const id = taskId ?? (await chat()).id
      await reserveAppearanceRequest(db, { taskId: id, turnNo, userId: user.id, request })
      return id
    }

    // Asked: applied by the agent, version + 1.
    const a = await reserved(1)
    const applied = await settle(a, true)
    expect(applied).toMatchObject({
      outcome: 'applied',
      reason: null,
      before: { version: 0, spec: { v: 1 } },
      after: { version: 1, spec: { v: 1, colors: { accent: '#2f6feb' } } },
      areas: ['colors'],
    })
    expect(await settle(a, true)).toBeNull()
    expect(await userAppearanceOf(db, user.id)).toMatchObject({ version: 1, updatedBy: 'agent' })

    // Not asked: a proposal with its preview; the look stays.
    const b = await reserved(1, gap)
    const proposed = await settle(b, false)
    expect(proposed).toMatchObject({
      outcome: 'proposed',
      reason: 'not_asked',
      after: { version: null },
      areas: ['frame'],
    })
    expect((await userAppearanceOf(db, user.id)).version).toBe(1)

    // Off.
    await setAppearanceAgentAccess(db, { userId: user.id, allowed: false })
    const c = await reserved(1)
    expect(await settle(c, true)).toMatchObject({ outcome: 'left', reason: 'off' })
    await setAppearanceAgentAccess(db, { userId: user.id, allowed: true })

    // Another person than the author of the chat.
    const stranger = await owner()
    const d = (await chat(stranger.user.id)).id
    await reserved(1, accent, d)
    expect(await settle(d, true)).toMatchObject({ outcome: 'left', reason: 'other_person' })

    // A picture removed before the end of the pass.
    const picture = await image(user.id)
    const e = await reserved(1, {
      kind: 'set',
      changes: { background: { kind: 'image', imageId: picture.id } },
    })
    await removeAppearanceImage(db, { userId: user.id, imageId: picture.id })
    expect(await settle(e, true)).toMatchObject({ outcome: 'left', reason: 'image_gone' })

    // Requests that are not ones.
    const f = await reserved(1)
    await db.appearanceChange.updateMany({
      where: { taskId: f },
      data: { requests: [{ kind: 'paint' }] },
    })
    expect(await settle(f, true)).toMatchObject({ outcome: 'left', reason: 'invalid' })

    // Failed and swept.
    const g = await reserved(1)
    expect(await failAppearanceChange(db, { taskId: g, turnNo: 1 })).toMatchObject({
      userId: user.id,
    })
    expect(await failAppearanceChange(db, { taskId: g, turnNo: 1 })).toBeNull()
    const h = await reserved(1)
    expect(await sweepReservedAppearanceChanges(db, new Date(Date.now() - 60_000))).toEqual([])
    const swept = await sweepReservedAppearanceChanges(db, new Date(Date.now() + 60_000))
    expect(swept.map((row) => row.taskId)).toContain(h)
    expect(await db.appearanceChange.findFirst({ where: { taskId: h } })).toMatchObject({
      status: 'left',
      reason: 'failed',
    })

    // The cards read their state; another person's are not there.
    const rows = await appearanceChangesOf(db, {
      userId: user.id,
      ids: [applied!.changeId, proposed!.changeId],
    })
    expect(rows.map((row) => [row.status, row.current])).toEqual([
      ['applied', true],
      ['proposed', false],
    ])
    expect(
      await appearanceChangesOf(db, { userId: stranger.user.id, ids: [applied!.changeId] }),
    ).toEqual([])
  })

  it('accepts or declines a proposal and reverts an applied change', async () => {
    const { user, chat } = await owner()
    const stranger = await owner()
    const turn = async (request: AppearanceRequest, asked: boolean) => {
      const { id } = await chat()
      await reserveAppearanceRequest(db, { taskId: id, turnNo: 1, userId: user.id, request })
      return (await settle(id, asked))!.changeId
    }
    const applied = await turn(accent, true)
    const proposal = await turn(gap, false)
    const declined = await turn({ kind: 'reset' }, false)

    expect(
      await codeOf(() =>
        decideAppearanceProposal(db, {
          userId: stranger.user.id,
          changeId: proposal,
          accept: true,
        }),
      ),
    ).toBe('APPEARANCE_CHANGE_NOT_FOUND')
    const accepted = await decideAppearanceProposal(db, {
      userId: user.id,
      changeId: proposal,
      accept: true,
    })
    expect(accepted).toMatchObject({
      status: 'accepted',
      appearance: {
        version: 2,
        updatedBy: 'user',
        spec: { v: 1, colors: { accent: '#2f6feb' }, frame: { gap: 32 } },
      },
    })
    expect(
      await codeOf(() =>
        decideAppearanceProposal(db, { userId: user.id, changeId: proposal, accept: false }),
      ),
    ).toBe('APPEARANCE_CHANGE_SETTLED')
    expect(
      await decideAppearanceProposal(db, { userId: user.id, changeId: declined, accept: false }),
    ).toEqual({ status: 'declined', appearance: null })

    // The look changed after the applied change: only with force.
    expect(
      await codeOf(() => revertAppearanceChange(db, { userId: user.id, changeId: applied })),
    ).toBe('APPEARANCE_CHANGED_SINCE')
    expect(
      await codeOf(() => revertAppearanceChange(db, { userId: user.id, changeId: declined })),
    ).toBe('APPEARANCE_CHANGE_SETTLED')
    // The accepted one is current: reverted without asking.
    expect(await revertAppearanceChange(db, { userId: user.id, changeId: proposal })).toMatchObject(
      {
        version: 3,
        spec: { v: 1, colors: { accent: '#2f6feb' } },
      },
    )
    expect(
      await revertAppearanceChange(db, { userId: user.id, changeId: applied, force: true }),
    ).toMatchObject({ version: 4, spec: { v: 1 } })
    expect(
      (await appearanceChangesOf(db, { userId: user.id, ids: [applied, proposal, declined] })).map(
        (row) => row.status,
      ),
    ).toEqual(['reverted', 'reverted', 'declined'])
  })

  it('goes with its user and its chat', async () => {
    const { user, chat } = await owner()
    const task = await chat()
    await saveUserAppearance(db, {
      userId: user.id,
      spec: { v: 1 },
      expectedVersion: 0,
      by: 'user',
    })
    await saveAppearanceTheme(db, { userId: user.id, name: 'Моя', spec: { v: 1 } })
    await image(user.id)
    await reserveAppearanceRequest(db, {
      taskId: task.id,
      turnNo: 1,
      userId: user.id,
      request: accent,
    })
    await db.task.delete({ where: { id: task.id } })
    expect(await db.appearanceChange.count({ where: { userId: user.id } })).toBe(0)
    await db.workspace.deleteMany({ where: { createdById: user.id } })
    await db.user.delete({ where: { id: user.id } })
    expect(await db.userAppearance.count({ where: { userId: user.id } })).toBe(0)
    expect(await db.appearanceTheme.count({ where: { userId: user.id } })).toBe(0)
    expect(await db.appearanceImage.count({ where: { userId: user.id } })).toBe(0)
  })
})
