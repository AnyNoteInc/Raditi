import {
  appearanceChangesOf,
  appearanceImagesOf,
  appearanceThemeOf,
  appearanceThemesOf,
  decideAppearanceProposal,
  removeAppearanceImage,
  removeAppearanceTheme,
  renameAppearanceTheme,
  revertAppearanceChange,
  saveAppearanceTheme,
  saveUserAppearance,
  setAppearanceAgentAccess,
  userAppearanceOf,
  appearanceImagesMapOf,
  type AppearanceChangeStatus,
  type PrismaClient,
} from '@repo/db'
import {
  appearanceAreasOf,
  appearanceChangeReasons,
  appearanceImageNotFound,
  appearanceRequestsSchema,
  appearanceSpecSchema,
  appearanceThemeNotFound,
  appearanceVersionChanged,
  applyAppearanceRequests,
  resetParts,
  type AppearanceArea,
  type AppearanceChangeReason,
  type AppearancePart,
  type AppearanceSpec,
  type ObjectStorage,
} from '@repo/domain'
import { z } from 'zod'

// The look of the cabinet of an account (docs/plan/109-appearance.md, §E.6): what the procedures of
// `appearance.*` do over @repo/db. Everything is keyed by the user of the session: no procedure
// takes whose look it changes. A refusal is a DomainError of the domain (`APPEARANCE_*`).

/** Where an uploaded picture is served (§E.8): built from two uuids, nothing else. */
export const appearanceImageUrl = (userId: string, imageId: string): string =>
  `/api/appearance/images/${userId}/${imageId}.webp`

const HEX_IN = /^#[0-9a-fA-F]{6}$/

/**
 * Every `#RRGGBB` of a spec as stored, lowercase (the edge takes any case, §C.1, hexInSchema).
 * Bounded: a spec is a few levels deep, anything deeper is left as is for the schema to refuse.
 */
export function lowercaseHexes(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return HEX_IN.test(value) ? value.toLowerCase() : value
  if (depth > 8 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((item) => lowercaseHexes(item, depth + 1))
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, item]) => [
      key,
      lowercaseHexes(item, depth + 1),
    ]),
  )
}

/** A spec at the edge of tRPC: hexes in any case, then the strict schema of the domain. */
export const appearanceSpecInputSchema = z.preprocess(
  (value) => lowercaseHexes(value),
  appearanceSpecSchema,
)

export interface AppearanceCurrent {
  version: number
  spec: AppearanceSpec
  agentMayChange: boolean
  /** null — there is no row yet. */
  updatedBy: 'user' | 'agent' | null
  updatedAt: string | null
  /** The saved look applied last, while the spec is still it. */
  themeId: string | null
}

type Log = (line: string) => void
const defaultLog: Log = (line) => console.error(line)

/** `appearance.current`: the look of the user now; no row — «Радити» at version 0. */
export async function currentAppearance(
  prisma: PrismaClient,
  userId: string,
  log: Log = defaultLog,
): Promise<AppearanceCurrent> {
  const state = await userAppearanceOf(prisma, userId)
  // Never the value: only that the row read as the default.
  if (state.storedInvalid) log('[appearance] appearance_spec_invalid')
  return {
    version: state.version,
    spec: state.spec,
    agentMayChange: state.agentMayChange,
    updatedBy: state.version === 0 ? null : state.updatedBy,
    updatedAt: state.updatedAt?.toISOString() ?? null,
    themeId: state.themeId,
  }
}

export async function saveAppearance(
  prisma: PrismaClient,
  userId: string,
  input: { spec: AppearanceSpec; expectedVersion: number },
): Promise<{ version: number }> {
  const saved = await saveUserAppearance(prisma, {
    userId,
    spec: input.spec,
    expectedVersion: input.expectedVersion,
    by: 'user',
  })
  return { version: saved.version }
}

/** «Сбросить оформление»: the parts given back to «Радити», or everything. */
export async function resetAppearance(
  prisma: PrismaClient,
  userId: string,
  input: { expectedVersion: number; parts?: readonly AppearancePart[] },
): Promise<{ version: number }> {
  const current = await userAppearanceOf(prisma, userId)
  if (current.version !== input.expectedVersion) throw appearanceVersionChanged()
  const spec = resetParts(current.spec, input.parts)
  // The write compares the version again under the user's lock.
  return saveAppearance(prisma, userId, { spec, expectedVersion: input.expectedVersion })
}

export async function setAgentAccess(
  prisma: PrismaClient,
  userId: string,
  allowed: boolean,
): Promise<{ allowed: boolean; version: number }> {
  const state = await setAppearanceAgentAccess(prisma, { userId, allowed })
  // The switch writes the row: without one before, it is made at version 1 with the default look,
  // so the caller takes the version too, or its next save would be refused as stale.
  return { allowed: state.agentMayChange, version: state.version }
}

// ── «Мои оформления» ─────────────────────────────────────────────────────────────────────────

export async function listThemes(prisma: PrismaClient, userId: string) {
  const rows = await appearanceThemesOf(prisma, userId)
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    spec: row.spec,
    updatedAt: row.updatedAt.toISOString(),
  }))
}

export async function saveTheme(
  prisma: PrismaClient,
  userId: string,
  input: { name: string; spec: AppearanceSpec },
): Promise<{ id: string }> {
  const row = await saveAppearanceTheme(prisma, { userId, name: input.name, spec: input.spec })
  return { id: row.id }
}

export async function renameTheme(
  prisma: PrismaClient,
  userId: string,
  input: { id: string; name: string },
): Promise<void> {
  await renameAppearanceTheme(prisma, { userId, themeId: input.id, name: input.name })
}

export async function removeTheme(
  prisma: PrismaClient,
  userId: string,
  input: { id: string },
): Promise<void> {
  await removeAppearanceTheme(prisma, { userId, themeId: input.id })
}

/** A saved look becomes the look of the account; its picture must still be the user's. */
export async function applyTheme(
  prisma: PrismaClient,
  userId: string,
  input: { id: string; expectedVersion: number },
): Promise<{ version: number }> {
  const theme = await appearanceThemeOf(prisma, { userId, themeId: input.id })
  if (!theme) throw appearanceThemeNotFound()
  const saved = await saveUserAppearance(prisma, {
    userId,
    spec: theme.spec,
    expectedVersion: input.expectedVersion,
    by: 'user',
    themeId: theme.id,
  })
  return { version: saved.version }
}

// ── The background pictures ──────────────────────────────────────────────────────────────────

export async function listImages(prisma: PrismaClient, userId: string) {
  const rows = await appearanceImagesOf(prisma, userId)
  return rows.map((row) => ({
    id: row.id,
    url: appearanceImageUrl(userId, row.id),
    width: row.width,
    height: row.height,
    swatches: row.swatches,
    average: row.average,
    createdAt: row.createdAt.toISOString(),
  }))
}

/**
 * Removes a picture: the row, then its object in `raditi-artifacts`. Without a store here the object
 * stays and the log says so (no ids); a failed delete of the object is logged the same way — the
 * row is gone, so nobody serves it again.
 */
export async function removeImage(
  prisma: PrismaClient,
  userId: string,
  input: { id: string },
  storage: (() => ObjectStorage) | null,
  log: Log = defaultLog,
): Promise<void> {
  const removed = await removeAppearanceImage(prisma, { userId, imageId: input.id })
  if (!removed) throw appearanceImageNotFound()
  if (!storage) {
    log('[appearance] appearance_image_object_left: no store in this process')
    return
  }
  try {
    await storage().delete('artifacts', removed.storageKey)
  } catch {
    log('[appearance] appearance_image_object_left: the store did not delete it')
  }
}

// ── The changes of the agent ─────────────────────────────────────────────────────────────────

export interface AppearanceChangeView {
  id: string
  status: AppearanceChangeStatus
  reason: AppearanceChangeReason | null
  areas: AppearanceArea[]
  /** Applied or accepted, and the look is still the one it made. */
  current: boolean
  /** A proposal folded over the look now: what «Применить» would make; null — it no longer makes one. */
  preview: AppearanceSpec | null
}

const reasonOf = (value: string | null): AppearanceChangeReason | null =>
  (appearanceChangeReasons as readonly string[]).includes(value ?? '')
    ? (value as AppearanceChangeReason)
    : null

/** The cards of the changes of a user (`appearance.changes`); another person's are not there. */
export async function readChanges(
  prisma: PrismaClient,
  userId: string,
  ids: readonly string[],
): Promise<AppearanceChangeView[]> {
  const rows = await appearanceChangesOf(prisma, { userId, ids })
  if (rows.length === 0) return []
  const [requestRows, state] = await Promise.all([
    prisma.appearanceChange.findMany({
      where: { id: { in: rows.map((row) => row.id) }, userId },
      select: { id: true, requests: true },
    }),
    userAppearanceOf(prisma, userId),
  ])
  const requestsById = new Map(
    requestRows.map((row) => {
      const parsed = appearanceRequestsSchema.safeParse(row.requests)
      return [row.id, parsed.success ? parsed.data : null] as const
    }),
  )
  const needsImages = rows.some((row) => row.status === 'proposed')
  const images = needsImages ? await appearanceImagesMapOf(prisma, userId) : new Map()

  return rows.map((row) => {
    const requests = requestsById.get(row.id) ?? null
    const reset = requests?.some((request) => request.kind === 'reset') ?? false
    let preview: AppearanceSpec | null = null
    let areas: AppearanceArea[] = []
    if (row.status === 'proposed') {
      if (requests) {
        try {
          preview = applyAppearanceRequests(state.spec, requests, { images })
          areas = appearanceAreasOf(state.spec, preview, { reset })
        } catch {
          // It no longer makes a look (a picture removed since): «Применить» refuses too.
          preview = null
        }
      }
    } else if (row.beforeSpec && row.afterSpec) {
      areas = appearanceAreasOf(row.beforeSpec, row.afterSpec, { reset })
    }
    return {
      id: row.id,
      status: row.status,
      reason: reasonOf(row.reason),
      areas,
      current: row.current,
      preview,
    }
  })
}

export async function applyProposal(
  prisma: PrismaClient,
  userId: string,
  changeId: string,
): Promise<{ version: number }> {
  const decision = await decideAppearanceProposal(prisma, { userId, changeId, accept: true })
  // An accepted decision always carries the look it wrote.
  return { version: decision.appearance?.version ?? 0 }
}

export async function declineProposal(
  prisma: PrismaClient,
  userId: string,
  changeId: string,
): Promise<void> {
  await decideAppearanceProposal(prisma, { userId, changeId, accept: false })
}

export async function revertChange(
  prisma: PrismaClient,
  userId: string,
  input: { changeId: string; force?: boolean },
): Promise<{ version: number }> {
  const written = await revertAppearanceChange(prisma, {
    userId,
    changeId: input.changeId,
    force: input.force,
  })
  return { version: written.version }
}
