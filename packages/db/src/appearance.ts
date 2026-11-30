import {
  appearanceChangedSince,
  appearanceChangeNotFound,
  appearanceChangeSettled,
  appearanceImageNotFound,
  appearanceImagesLimit,
  appearanceInvalid,
  appearanceInvalidOf,
  appearanceLimits,
  appearanceRequestSchema,
  appearanceRequestsSchema,
  appearanceSpecSchema,
  appearanceThemeNameTaken,
  appearanceThemeNotFound,
  appearanceThemesLimit,
  appearanceTurnLimit,
  appearanceVersionChanged,
  appearanceAreasOf,
  applyAppearanceRequests,
  hexSchema,
  isDomainError,
  type AppearanceArea,
  type AppearanceChangeReason,
  type AppearanceRequest,
  type AppearanceSpec,
} from '@repo/domain'
import { z } from 'zod'

import { Prisma, type PrismaClient } from './generated/prisma/client.ts'
import { uuidv7 } from './uuidv7.ts'

// The look of the cabinet of an account (docs/plan/109-appearance.md, §C.3, §C.4, §E.1): the spec
// of a user under compare and set, «Мои оформления», the uploaded background pictures, and the
// changes the agent reserves in a turn — settled by core at the end of the pass (applied, a
// proposal, or left with a reason) and decided or reverted by the client afterwards.
//
// Every write of a user's look takes one advisory lock of that user and then the row FOR UPDATE,
// so the cabinet, the end of a pass and a decision of a card never interleave. A stored JSON is
// read through the schema of @repo/domain: a row no writer would have written reads as the
// default and says so (`storedInvalid`), never its value.

type Tx = Prisma.TransactionClient
type Db = Pick<PrismaClient, '$transaction'>

export type AppearanceAuthor = 'user' | 'agent'

export const appearanceChangeStatuses = [
  'reserved',
  'applied',
  'proposed',
  'accepted',
  'declined',
  'reverted',
  'left',
] as const
export type AppearanceChangeStatus = (typeof appearanceChangeStatuses)[number]

const defaultSpec = (): AppearanceSpec => ({ v: 1 })

const json = (value: unknown) => value as Prisma.InputJsonValue

/** A stored spec: the domain's schema, or the default and a mark that the row was not one. */
function storedSpec(value: unknown): { spec: AppearanceSpec; invalid: boolean } {
  const parsed = appearanceSpecSchema.safeParse(value)
  return parsed.success
    ? { spec: parsed.data, invalid: false }
    : { spec: defaultSpec(), invalid: true }
}

const storedSpecOrNull = (value: unknown): AppearanceSpec | null => {
  if (value === null || value === undefined) return null
  const parsed = appearanceSpecSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** A spec given by a caller: the domain's schema, or APPEARANCE_INVALID (path, never the value). */
function checkedSpec(value: unknown): AppearanceSpec {
  const parsed = appearanceSpecSchema.safeParse(value)
  if (!parsed.success) throw appearanceInvalidOf(parsed.error)
  return parsed.data
}

/**
 * An id from a caller (a form, a card, a tool): anything but a uuid is simply not there, never a
 * database error on the uuid column.
 */
const isUuid = (value: string) => z.uuid().safeParse(value).success

const lock = (tx: Tx, key: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`

// ── The look of a user ───────────────────────────────────────────────────────────────────────

/** The look of a user now. No row — «Радити» at version 0, the agent allowed. */
export interface UserAppearanceState {
  spec: AppearanceSpec
  /** 0 — no row yet: the first save passes `expectedVersion: 0`. */
  version: number
  agentMayChange: boolean
  /** The saved look applied last, while the spec is still it. */
  themeId: string | null
  updatedBy: AppearanceAuthor
  updatedAt: Date | null
  /** The stored spec did not pass the schema and reads as the default: the caller logs the code. */
  storedInvalid: boolean
}

const userAppearanceSelect = {
  spec: true,
  version: true,
  agentMayChange: true,
  themeId: true,
  updatedBy: true,
  updatedAt: true,
} as const

type UserAppearanceRow = Prisma.UserAppearanceGetPayload<{ select: typeof userAppearanceSelect }>

function stateOf(row: UserAppearanceRow | null): UserAppearanceState {
  if (!row)
    return {
      spec: defaultSpec(),
      version: 0,
      agentMayChange: true,
      themeId: null,
      updatedBy: 'user',
      updatedAt: null,
      storedInvalid: false,
    }
  const { spec, invalid } = storedSpec(row.spec)
  return {
    spec,
    version: row.version,
    agentMayChange: row.agentMayChange,
    themeId: row.themeId,
    updatedBy: row.updatedBy === 'agent' ? 'agent' : 'user',
    updatedAt: row.updatedAt,
    storedInvalid: invalid,
  }
}

export async function userAppearanceOf(
  db: Pick<PrismaClient, 'userAppearance'>,
  userId: string,
): Promise<UserAppearanceState> {
  const row = await db.userAppearance.findUnique({
    where: { userId },
    select: userAppearanceSelect,
  })
  return stateOf(row)
}

/** The look of a user locked for its change: the user's advisory lock, then the row. */
async function lockedUserAppearance(tx: Tx, userId: string): Promise<UserAppearanceState> {
  await lock(tx, `appearance-user:${userId}`)
  await tx.$queryRaw`SELECT user_id FROM user_appearance WHERE user_id = ${userId}::uuid FOR UPDATE`
  return stateOf(
    await tx.userAppearance.findUnique({ where: { userId }, select: userAppearanceSelect }),
  )
}

/** Writes a new spec over the locked `current`: version + 1, or the row at version 1. */
async function writeSpec(
  tx: Tx,
  userId: string,
  current: UserAppearanceState,
  spec: AppearanceSpec,
  by: AppearanceAuthor,
  themeId: string | null = null,
): Promise<UserAppearanceState> {
  const row = await tx.userAppearance.upsert({
    where: { userId },
    create: { userId, spec: json(spec), version: 1, updatedBy: by, themeId },
    update: { spec: json(spec), version: current.version + 1, updatedBy: by, themeId },
    select: userAppearanceSelect,
  })
  return stateOf(row)
}

/** The ids of the pictures of a user with their colours: the context of folding and resolving. */
export async function appearanceImagesMapOf(
  db: Pick<PrismaClient, 'appearanceImage'>,
  userId: string,
): Promise<Map<string, { swatches: string[]; average: string }>> {
  const rows = await db.appearanceImage.findMany({
    where: { userId },
    select: { id: true, swatches: true, average: true },
  })
  return new Map(
    rows.map((row) => [row.id, { swatches: swatchesOf(row.swatches), average: row.average }]),
  )
}

/** The spec with an `image` background the user no longer owns made solid, as removing it does. */
async function withOwnedImage(
  tx: Tx,
  userId: string,
  spec: AppearanceSpec,
): Promise<AppearanceSpec> {
  if (spec.background?.kind !== 'image') return spec
  const owned = await tx.appearanceImage.count({
    where: { id: spec.background.imageId, userId },
  })
  return owned === 0 ? { ...spec, background: { kind: 'solid' } } : spec
}

/** A spec with an `image` background takes only one of the owner's pictures (§0.2). */
async function checkImageOwned(tx: Tx, userId: string, spec: AppearanceSpec): Promise<void> {
  if (spec.background?.kind !== 'image') return
  const owned = await tx.appearanceImage.count({
    where: { id: spec.background.imageId, userId },
  })
  if (owned === 0) throw appearanceImageNotFound()
}

/**
 * The client saves a look (§E.6): compare and set on `expectedVersion` — 0 while there is no row —
 * or APPEARANCE_VERSION_CHANGED. The spec passes the domain's schema; an `image` background is one
 * of the user's pictures; `themeId` — the saved look it applies — is one of the user's.
 */
export async function saveUserAppearance(
  db: Db,
  input: {
    userId: string
    spec: unknown
    expectedVersion: number
    by: AppearanceAuthor
    themeId?: string | null
  },
): Promise<UserAppearanceState> {
  const spec = checkedSpec(input.spec)
  return db.$transaction(async (tx) => {
    const current = await lockedUserAppearance(tx, input.userId)
    if (current.version !== input.expectedVersion) throw appearanceVersionChanged()
    await checkImageOwned(tx, input.userId, spec)
    const themeId = input.themeId ?? null
    if (themeId !== null) {
      if (!isUuid(themeId)) throw appearanceThemeNotFound()
      const theme = await tx.appearanceTheme.count({ where: { id: themeId, userId: input.userId } })
      if (theme === 0) throw appearanceThemeNotFound()
    }
    return writeSpec(tx, input.userId, current, spec, input.by, themeId)
  })
}

/** «Агент может менять оформление» (Оф8): the look and its version stay. */
export async function setAppearanceAgentAccess(
  db: Db,
  input: { userId: string; allowed: boolean },
): Promise<UserAppearanceState> {
  return db.$transaction(async (tx) => {
    await lockedUserAppearance(tx, input.userId)
    const row = await tx.userAppearance.upsert({
      where: { userId: input.userId },
      create: { userId: input.userId, agentMayChange: input.allowed },
      update: { agentMayChange: input.allowed },
      select: userAppearanceSelect,
    })
    return stateOf(row)
  })
}

// ── «Мои оформления» ─────────────────────────────────────────────────────────────────────────

export interface AppearanceThemeRow {
  id: string
  name: string
  spec: AppearanceSpec
  createdAt: Date
  updatedAt: Date
  storedInvalid: boolean
}

const themeSelect = { id: true, name: true, spec: true, createdAt: true, updatedAt: true } as const

function themeOf(row: Prisma.AppearanceThemeGetPayload<{ select: typeof themeSelect }>) {
  const { spec, invalid } = storedSpec(row.spec)
  return { ...row, spec, storedInvalid: invalid }
}

/** The name of a saved look: trimmed, 1 to 40 characters. */
function themeNameOf(name: string): string {
  const trimmed = name.trim()
  if (trimmed.length < 1 || trimmed.length > appearanceLimits.themeNameChars)
    throw appearanceInvalid('The look does not pass its checks. name: 1 to 40 characters')
  return trimmed
}

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

const lockThemes = (tx: Tx, userId: string) => lock(tx, `appearance-themes:${userId}`)

/** The saved looks of a user, newest first. */
export async function appearanceThemesOf(
  db: Pick<PrismaClient, 'appearanceTheme'>,
  userId: string,
): Promise<AppearanceThemeRow[]> {
  const rows = await db.appearanceTheme.findMany({
    where: { userId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: appearanceLimits.themes,
    select: themeSelect,
  })
  return rows.map(themeOf)
}

/** One saved look of a user; null — not there or someone else's. */
export async function appearanceThemeOf(
  db: Pick<PrismaClient, 'appearanceTheme'>,
  input: { userId: string; themeId: string },
): Promise<AppearanceThemeRow | null> {
  if (!isUuid(input.themeId)) return null
  const row = await db.appearanceTheme.findFirst({
    where: { id: input.themeId, userId: input.userId },
    select: themeSelect,
  })
  return row ? themeOf(row) : null
}

/** Saves a look under a new name: at most 24 a user, the name unique. */
export async function saveAppearanceTheme(
  db: Db,
  input: { userId: string; name: string; spec: unknown },
): Promise<AppearanceThemeRow> {
  const name = themeNameOf(input.name)
  const spec = checkedSpec(input.spec)
  try {
    return await db.$transaction(async (tx) => {
      await lockThemes(tx, input.userId)
      if (
        (await tx.appearanceTheme.count({ where: { userId: input.userId } })) >=
        appearanceLimits.themes
      )
        throw appearanceThemesLimit()
      if ((await tx.appearanceTheme.count({ where: { userId: input.userId, name } })) > 0)
        throw appearanceThemeNameTaken()
      const row = await tx.appearanceTheme.create({
        data: { id: uuidv7(), userId: input.userId, name, spec: json(spec) },
        select: themeSelect,
      })
      return themeOf(row)
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw appearanceThemeNameTaken()
    throw error
  }
}

export async function renameAppearanceTheme(
  db: Db,
  input: { userId: string; themeId: string; name: string },
): Promise<AppearanceThemeRow> {
  const name = themeNameOf(input.name)
  if (!isUuid(input.themeId)) throw appearanceThemeNotFound()
  try {
    return await db.$transaction(async (tx) => {
      await lockThemes(tx, input.userId)
      const theme = await tx.appearanceTheme.findFirst({
        where: { id: input.themeId, userId: input.userId },
        select: { id: true, name: true },
      })
      if (!theme) throw appearanceThemeNotFound()
      if (theme.name !== name) {
        const taken = await tx.appearanceTheme.count({ where: { userId: input.userId, name } })
        if (taken > 0) throw appearanceThemeNameTaken()
      }
      return themeOf(
        await tx.appearanceTheme.update({
          where: { id: theme.id },
          data: { name },
          select: themeSelect,
        }),
      )
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw appearanceThemeNameTaken()
    throw error
  }
}

/** Removes a saved look; the look applied from it stays (`theme_id` becomes NULL). */
export async function removeAppearanceTheme(
  db: Pick<PrismaClient, 'appearanceTheme'>,
  input: { userId: string; themeId: string },
): Promise<void> {
  if (!isUuid(input.themeId)) throw appearanceThemeNotFound()
  const removed = await db.appearanceTheme.deleteMany({
    where: { id: input.themeId, userId: input.userId },
  })
  if (removed.count === 0) throw appearanceThemeNotFound()
}

// ── The background pictures ──────────────────────────────────────────────────────────────────

const swatchListSchema = z.array(hexSchema).max(appearanceLimits.swatches)

function swatchesOf(value: unknown): string[] {
  const parsed = swatchListSchema.safeParse(value)
  return parsed.success ? parsed.data : []
}

/** The key of a picture in `raditi-artifacts` (§E.1): one key per user and picture. */
export const appearanceImageKey = (userId: string, imageId: string) =>
  `appearance/${userId}/${imageId}.webp`

export interface AppearanceImageRow {
  id: string
  storageKey: string
  width: number
  height: number
  bytes: number
  swatches: string[]
  average: string
  luminanceLow: number
  luminanceHigh: number
  createdAt: Date
}

const imageSelect = {
  id: true,
  storageKey: true,
  width: true,
  height: true,
  bytes: true,
  swatches: true,
  average: true,
  luminanceLow: true,
  luminanceHigh: true,
  createdAt: true,
} as const

const imageOf = (
  row: Prisma.AppearanceImageGetPayload<{ select: typeof imageSelect }>,
): AppearanceImageRow => ({ ...row, swatches: swatchesOf(row.swatches) })

/** The pictures of a user, newest first. */
export async function appearanceImagesOf(
  db: Pick<PrismaClient, 'appearanceImage'>,
  userId: string,
): Promise<AppearanceImageRow[]> {
  const rows = await db.appearanceImage.findMany({
    where: { userId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: appearanceLimits.images,
    select: imageSelect,
  })
  return rows.map(imageOf)
}

/** A picture of this user; null — not there, someone else's or removed (never told apart). */
export async function appearanceImageOwned(
  db: Pick<PrismaClient, 'appearanceImage'>,
  input: { userId: string; imageId: string },
): Promise<AppearanceImageRow | null> {
  if (!isUuid(input.imageId)) return null
  const row = await db.appearanceImage.findFirst({
    where: { id: input.imageId, userId: input.userId },
    select: imageSelect,
  })
  return row ? imageOf(row) : null
}

const imageInputSchema = z.strictObject({
  width: z.number().int().min(1).max(appearanceLimits.imageSide),
  height: z.number().int().min(1).max(appearanceLimits.imageSide),
  bytes: z.number().int().min(1).max(appearanceLimits.imageBytesStored),
  swatches: swatchListSchema,
  average: hexSchema,
  luminanceLow: z.number().min(0).max(1),
  luminanceHigh: z.number().min(0).max(1),
})

/**
 * Records a picture stored under `appearanceImageKey(userId, id)`: at most 12 a user
 * (APPEARANCE_IMAGES_LIMIT). The caller uploaded the object before and removes it on a refusal.
 */
export async function insertAppearanceImage(
  db: Db,
  input: {
    userId: string
    id: string
    width: number
    height: number
    bytes: number
    swatches: string[]
    average: string
    luminanceLow: number
    luminanceHigh: number
  },
): Promise<AppearanceImageRow> {
  const { userId, id, ...fields } = input
  const parsed = imageInputSchema.safeParse(fields)
  // The key's CHECK takes lowercase uuids only (appearance_images_storage_key_check).
  if (
    !parsed.success ||
    parsed.data.luminanceHigh < parsed.data.luminanceLow ||
    !isUuid(id) ||
    id !== id.toLowerCase()
  )
    throw appearanceInvalid('The picture does not pass its checks')
  return db.$transaction(async (tx) => {
    await lock(tx, `appearance-images:${userId}`)
    if ((await tx.appearanceImage.count({ where: { userId } })) >= appearanceLimits.images)
      throw appearanceImagesLimit()
    return imageOf(
      await tx.appearanceImage.create({
        data: {
          id,
          userId,
          storageKey: appearanceImageKey(userId, id),
          ...parsed.data,
          swatches: json(parsed.data.swatches),
        },
        select: imageSelect,
      }),
    )
  })
}

/**
 * Removes a picture of a user: its key for the caller to delete; null — not the user's. The saved
 * look with it on the background gets a solid one in the same transaction (by the user, version
 * + 1), so the look never names a picture that is gone.
 */
export async function removeAppearanceImage(
  db: Db,
  input: { userId: string; imageId: string },
): Promise<{ storageKey: string } | null> {
  if (!isUuid(input.imageId)) return null
  return db.$transaction(async (tx) => {
    const current = await lockedUserAppearance(tx, input.userId)
    const row = await tx.appearanceImage.findFirst({
      where: { id: input.imageId, userId: input.userId },
      select: { id: true, storageKey: true },
    })
    if (!row) return null
    await tx.appearanceImage.delete({ where: { id: row.id } })
    const background = current.spec.background
    if (background?.kind === 'image' && background.imageId === row.id)
      await writeSpec(
        tx,
        input.userId,
        current,
        { ...current.spec, background: { kind: 'solid' } },
        'user',
      )
    return { storageKey: row.storageKey }
  })
}

// ── The changes of the agent ─────────────────────────────────────────────────────────────────

/**
 * A request of `appearance_set` or `appearance_reset` kept for the end of the pass (§C.3, step 1):
 * one row a turn, at most 5 requests (APPEARANCE_TURN_LIMIT), at most 32 KiB together. `userId`
 * is the author of the chat as mcp knows it; core checks it again when it settles.
 */
export async function reserveAppearanceRequest(
  db: Db,
  input: { taskId: string; turnNo: number; userId: string; request: AppearanceRequest },
): Promise<{ changeId: string; count: number }> {
  const parsed = appearanceRequestSchema.safeParse(input.request)
  if (!parsed.success) throw appearanceInvalidOf(parsed.error)
  const request = parsed.data
  return db.$transaction(async (tx) => {
    // The same lock as the end of the pass and its failure, then the row FOR UPDATE: a request
    // never joins a change settled meanwhile.
    await lock(tx, `appearance-turn:${input.taskId}:${input.turnNo}`)
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM appearance_changes
      WHERE task_id = ${input.taskId}::uuid AND turn_no = ${input.turnNo}
      FOR UPDATE`
    const row = locked[0]
      ? await tx.appearanceChange.findUniqueOrThrow({
          where: { id: locked[0].id },
          select: { id: true, status: true, requests: true },
        })
      : null
    if (!row) {
      // The pass of the turn is over (its assignments all finished): nobody would settle a new row.
      const assignments = await tx.turnAssignment.findMany({
        where: { taskId: input.taskId, turnNo: input.turnNo },
        select: { finishedAt: true },
      })
      if (assignments.length > 0 && assignments.every((one) => one.finishedAt !== null))
        throw appearanceChangeSettled()
      const created = await tx.appearanceChange.create({
        data: {
          id: uuidv7(),
          userId: input.userId,
          taskId: input.taskId,
          turnNo: input.turnNo,
          requests: json([request]),
        },
        select: { id: true },
      })
      return { changeId: created.id, count: 1 }
    }
    if (row.status !== 'reserved') throw appearanceChangeSettled()
    const earlier = Array.isArray(row.requests) ? row.requests : []
    if (earlier.length >= appearanceLimits.changesPerTurn) throw appearanceTurnLimit()
    const next = appearanceRequestsSchema.safeParse([...earlier, request])
    if (!next.success) throw appearanceInvalidOf(next.error)
    await tx.appearanceChange.update({
      where: { id: row.id },
      data: { requests: json(next.data) },
    })
    return { changeId: row.id, count: next.data.length }
  })
}

/** What the end of a pass did with the requests of its turn (§C.3, step 4). */
export type SettledAppearanceChange = {
  changeId: string
  userId: string
  /** The requests as stored; empty when they did not pass the schema. */
  requests: AppearanceRequest[]
  before: { spec: AppearanceSpec; version: number }
} & (
  | {
      outcome: 'applied'
      reason: null
      after: { spec: AppearanceSpec; version: number }
      areas: AppearanceArea[]
    }
  | {
      /** `after.spec` — the requests folded over the look at the end of the pass: the preview. */
      outcome: 'proposed'
      reason: 'not_asked'
      after: { spec: AppearanceSpec; version: null }
      areas: AppearanceArea[]
    }
  | {
      outcome: 'left'
      reason: Exclude<AppearanceChangeReason, 'not_asked'>
      after: null
      areas: AppearanceArea[]
    }
)

type FoldResult =
  { ok: true; spec: AppearanceSpec } | { ok: false; reason: 'invalid' | 'image_gone' }

function fold(
  spec: AppearanceSpec,
  requests: AppearanceRequest[],
  images: ReadonlyMap<string, { swatches: readonly string[] }>,
): FoldResult {
  try {
    return { ok: true, spec: applyAppearanceRequests(spec, requests, { images }) }
  } catch (error) {
    if (isDomainError(error) && error.code === 'APPEARANCE_IMAGE_NOT_FOUND')
      return { ok: false, reason: 'image_gone' }
    if (isDomainError(error) && error.code === 'APPEARANCE_INVALID')
      return { ok: false, reason: 'invalid' }
    throw error
  }
}

const parsedRequests = (value: unknown): AppearanceRequest[] | null => {
  const parsed = appearanceRequestsSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

const hasReset = (requests: readonly AppearanceRequest[]) =>
  requests.some((request) => request.kind === 'reset')

/**
 * Settles the requests of a completed pass in the caller's transaction (§C.3, step 4), so that
 * core writes the card `feed.appearance_change` in the same one. null — no reserved row (none,
 * or settled already). The row FOR UPDATE; another person than the author of the chat —
 * `left/other_person`; the agent not allowed — `left/off`; the folded requests not a look —
 * `left/invalid`, or `left/image_gone`; `asked` — applied (version + 1, by the agent); otherwise a
 * proposal with the preview in `after_spec`.
 */
export async function settleAppearanceChange(
  tx: Tx,
  input: { taskId: string; turnNo: number; asked: boolean },
): Promise<SettledAppearanceChange | null> {
  await lock(tx, `appearance-turn:${input.taskId}:${input.turnNo}`)
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM appearance_changes
    WHERE task_id = ${input.taskId}::uuid AND turn_no = ${input.turnNo} AND status = 'reserved'
    FOR UPDATE`
  const changeId = locked[0]?.id
  if (changeId === undefined) return null
  const row = await tx.appearanceChange.findUniqueOrThrow({
    where: { id: changeId },
    select: { userId: true, requests: true, task: { select: { createdById: true } } },
  })
  const requests = parsedRequests(row.requests)
  const now = new Date()
  const current = await lockedUserAppearance(tx, row.userId)
  const before = { spec: current.spec, version: current.version }

  const leave = async (
    reason: Exclude<AppearanceChangeReason, 'not_asked'>,
  ): Promise<SettledAppearanceChange> => {
    await tx.appearanceChange.update({
      where: { id: changeId },
      data: { status: 'left', reason, settledAt: now },
    })
    return {
      changeId,
      userId: row.userId,
      requests: requests ?? [],
      before,
      outcome: 'left',
      reason,
      after: null,
      areas: [],
    }
  }

  if (row.task.createdById !== row.userId) return leave('other_person')
  if (!current.agentMayChange) return leave('off')
  if (!requests) return leave('invalid')
  const folded = fold(current.spec, requests, await appearanceImagesMapOf(tx, row.userId))
  if (!folded.ok) return leave(folded.reason)
  const areas = appearanceAreasOf(current.spec, folded.spec, { reset: hasReset(requests) })

  if (input.asked) {
    const written = await writeSpec(tx, row.userId, current, folded.spec, 'agent')
    await tx.appearanceChange.update({
      where: { id: changeId },
      data: {
        status: 'applied',
        beforeSpec: json(current.spec),
        afterSpec: json(written.spec),
        beforeVersion: current.version,
        afterVersion: written.version,
        settledAt: now,
      },
    })
    return {
      changeId,
      userId: row.userId,
      requests,
      before,
      outcome: 'applied',
      reason: null,
      after: { spec: written.spec, version: written.version },
      areas,
    }
  }
  await tx.appearanceChange.update({
    where: { id: changeId },
    data: {
      status: 'proposed',
      reason: 'not_asked',
      beforeSpec: json(current.spec),
      afterSpec: json(folded.spec),
      beforeVersion: current.version,
      settledAt: now,
    },
  })
  return {
    changeId,
    userId: row.userId,
    requests,
    before,
    outcome: 'proposed',
    reason: 'not_asked',
    after: { spec: folded.spec, version: null },
    areas,
  }
}

/**
 * The requests of a failed or cancelled turn, left at once (`left/failed`, §C.3): never applied.
 * null — nothing reserved. Takes the client (its own transaction) or a transaction client; holds
 * the lock of the turn, as a reservation does.
 */
export async function failAppearanceChange(
  db: Db | Tx,
  input: { taskId: string; turnNo: number },
): Promise<{ changeId: string; userId: string } | null> {
  const run = async (tx: Tx) => {
    await lock(tx, `appearance-turn:${input.taskId}:${input.turnNo}`)
    const rows = await tx.$queryRaw<{ id: string; user_id: string }[]>`
      UPDATE appearance_changes
      SET status = 'left', reason = 'failed', settled_at = now()
      WHERE task_id = ${input.taskId}::uuid AND turn_no = ${input.turnNo} AND status = 'reserved'
      RETURNING id, user_id`
    const row = rows[0]
    return row ? { changeId: row.id, userId: row.user_id } : null
  }
  return '$transaction' in db ? db.$transaction(run) : run(db)
}

/**
 * Reserved changes no end of a turn settled — the pass was lost — older than `before`: left as
 * failed, without a card (§C.3, `sweep`). A turn still assigned ends its own, as for the memory.
 */
export async function sweepReservedAppearanceChanges(
  db: Pick<PrismaClient, 'appearanceChange'>,
  before: Date,
  limit = 100,
): Promise<{ id: string; taskId: string; turnNo: number; userId: string }[]> {
  const stale = await db.appearanceChange.findMany({
    where: {
      status: 'reserved',
      createdAt: { lt: before },
      task: { turnAssignments: { none: { finishedAt: null } } },
    },
    orderBy: { createdAt: 'asc' },
    take: limit,
    select: { id: true, taskId: true, turnNo: true, userId: true },
  })
  const closed: { id: string; taskId: string; turnNo: number; userId: string }[] = []
  for (const row of stale) {
    const done = await db.appearanceChange.updateMany({
      where: { id: row.id, status: 'reserved' },
      data: { status: 'left', reason: 'failed', settledAt: new Date() },
    })
    if (done.count === 1) closed.push(row)
  }
  return closed
}

/** A change as its card reads it (`appearance.changes`). */
export interface AppearanceChangeRow {
  id: string
  taskId: string
  turnNo: number
  status: AppearanceChangeStatus
  reason: AppearanceChangeReason | null
  beforeSpec: AppearanceSpec | null
  /** Applied or accepted — the look it made; proposed — the preview at the end of the pass. */
  afterSpec: AppearanceSpec | null
  beforeVersion: number | null
  afterVersion: number | null
  /** Applied or accepted, and the look is still the one it made: «Вернуть как было» without asking. */
  current: boolean
  createdAt: Date
  settledAt: Date | null
  decidedAt: Date | null
}

const changeSelect = {
  id: true,
  taskId: true,
  turnNo: true,
  status: true,
  reason: true,
  beforeSpec: true,
  afterSpec: true,
  beforeVersion: true,
  afterVersion: true,
  createdAt: true,
  settledAt: true,
  decidedAt: true,
} as const

const appliedStatuses: readonly string[] = ['applied', 'accepted']

/** The changes of a user by their ids (at most 50); another person's are not there. */
export async function appearanceChangesOf(
  db: Pick<PrismaClient, 'appearanceChange' | 'userAppearance'>,
  input: { userId: string; ids: readonly string[] },
): Promise<AppearanceChangeRow[]> {
  const ids = [...new Set(input.ids.filter(isUuid))].slice(0, appearanceLimits.changesRead)
  if (ids.length === 0) return []
  const [rows, state] = await Promise.all([
    db.appearanceChange.findMany({
      where: { id: { in: ids }, userId: input.userId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: changeSelect,
    }),
    userAppearanceOf(db, input.userId),
  ])
  return rows.map((row) => ({
    ...row,
    status: row.status as AppearanceChangeStatus,
    reason: row.reason as AppearanceChangeReason | null,
    beforeSpec: storedSpecOrNull(row.beforeSpec),
    afterSpec: storedSpecOrNull(row.afterSpec),
    current: appliedStatuses.includes(row.status) && row.afterVersion === state.version,
  }))
}

/** A change of a user locked for a decision; APPEARANCE_CHANGE_NOT_FOUND otherwise. */
async function lockedChange(tx: Tx, userId: string, changeId: string) {
  if (!isUuid(changeId)) throw appearanceChangeNotFound()
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM appearance_changes
    WHERE id = ${changeId}::uuid AND user_id = ${userId}::uuid
    FOR UPDATE`
  if (locked.length === 0) throw appearanceChangeNotFound()
  return tx.appearanceChange.findUniqueOrThrow({
    where: { id: changeId },
    select: { id: true, status: true, requests: true, beforeSpec: true, afterVersion: true },
  })
}

export type AppearanceDecision =
  { status: 'accepted'; appearance: UserAppearanceState } | { status: 'declined'; appearance: null }

/**
 * «Применить» or «Не нужно» of a proposal (§C.4). Accepting folds the requests again over the look
 * now — the user's own act, by the user — and throws APPEARANCE_INVALID or
 * APPEARANCE_IMAGE_NOT_FOUND when they no longer make a look, the proposal staying open. Not a
 * proposal any more — APPEARANCE_CHANGE_SETTLED.
 */
export async function decideAppearanceProposal(
  db: Db,
  input: { userId: string; changeId: string; accept: boolean },
): Promise<AppearanceDecision> {
  return db.$transaction(async (tx) => {
    const change = await lockedChange(tx, input.userId, input.changeId)
    if (change.status !== 'proposed') throw appearanceChangeSettled()
    const now = new Date()
    if (!input.accept) {
      await tx.appearanceChange.update({
        where: { id: change.id },
        data: { status: 'declined', decidedAt: now },
      })
      return { status: 'declined', appearance: null }
    }
    const requests = parsedRequests(change.requests)
    if (!requests) throw appearanceInvalid()
    const current = await lockedUserAppearance(tx, input.userId)
    const spec = applyAppearanceRequests(current.spec, requests, {
      images: await appearanceImagesMapOf(tx, input.userId),
    })
    const written = await writeSpec(tx, input.userId, current, spec, 'user')
    await tx.appearanceChange.update({
      where: { id: change.id },
      data: {
        status: 'accepted',
        beforeSpec: json(current.spec),
        afterSpec: json(written.spec),
        beforeVersion: current.version,
        afterVersion: written.version,
        decidedAt: now,
      },
    })
    return { status: 'accepted', appearance: written }
  })
}

/**
 * «Вернуть как было» (§C.4): the look before an applied or accepted change, by the user. The look
 * changed after it — APPEARANCE_CHANGED_SINCE unless `force`; not applied or accepted (any more) —
 * APPEARANCE_CHANGE_SETTLED.
 */
export async function revertAppearanceChange(
  db: Db,
  input: { userId: string; changeId: string; force?: boolean },
): Promise<UserAppearanceState> {
  return db.$transaction(async (tx) => {
    const change = await lockedChange(tx, input.userId, input.changeId)
    if (!appliedStatuses.includes(change.status)) throw appearanceChangeSettled()
    const current = await lockedUserAppearance(tx, input.userId)
    if (current.version !== change.afterVersion && input.force !== true)
      throw appearanceChangedSince()
    // A picture removed since: the background it was goes solid, never a look that names it.
    const spec = await withOwnedImage(
      tx,
      input.userId,
      storedSpecOrNull(change.beforeSpec) ?? defaultSpec(),
    )
    const written = await writeSpec(tx, input.userId, current, spec, 'user')
    await tx.appearanceChange.update({
      where: { id: change.id },
      data: { status: 'reverted', decidedAt: new Date() },
    })
    return written
  })
}
