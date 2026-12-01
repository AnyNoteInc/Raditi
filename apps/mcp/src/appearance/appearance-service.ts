import type { AppearanceImageRow, UserAppearanceState } from '@repo/db'
import {
  appearanceAgentCatalog,
  appearanceCheckArgumentsSchema,
  appearanceGetArgumentsSchema,
  appearanceInvalidMessage,
  appearanceLimits,
  appearanceLookOf,
  appearancePresetIds,
  appearancePresets,
  appearanceResetArgumentsSchema,
  appearanceSetArgumentsSchema,
  appearanceToolsOffered,
  appearanceTurnLimit,
  applyAppearanceChanges,
  applyAppearanceRequests,
  isDomainError,
  resolveAppearance,
  type AppearanceBackground,
  type AppearanceChanges,
  type AppearanceRequest,
  type AppearanceSpec,
  type ResolvedAppearance,
  type ResolvedScheme,
} from '@repo/domain'
import type { z } from 'zod'

import type { McpTurnAccess } from '../access/mcp-access.ts'
import { MCP_UNATTENDED_REFUSAL } from '../access/mcp-policy.ts'

/**
 * The look of the cabinet («Оформление») for the agent (docs/plan/109-appearance.md, §C.1–§C.3):
 * the look of the chat's author — only ever `access.appearance.userId` of the admitted turn, never
 * an argument. `appearance_get` and `appearance_check` answer at once and write nothing;
 * `appearance_set` and `appearance_reset` are checked, tried over the look now and reserved for the
 * end of the turn — core applies them at once only when the author asked about the look in the
 * words of this pass, otherwise the client gets a proposal (Оф19, Оф20).
 */
export interface McpAppearanceStore {
  /** The look of the user now; no row — «Радити» at version 0. */
  appearance(userId: string): Promise<UserAppearanceState>
  /** The user's uploaded background pictures, newest first. */
  images(userId: string): Promise<AppearanceImageRow[]>
  /** What this turn reserved already, in its order; none — empty. */
  turnRequests(input: { taskId: string; turnNo: number }): Promise<AppearanceRequest[]>
  reserve(input: {
    taskId: string
    turnNo: number
    userId: string
    request: AppearanceRequest
  }): Promise<{ changeId: string; count: number }>
}

export type McpAppearanceAnswer =
  { ok: true; value: unknown } | { ok: false; code: string; message: string }

/** What `appearance_check`, `appearance_set` and `appearance_reset` tell about where it shows. */
export type AppearanceNote =
  'moving_background_wide_screens_only' | 'image_hidden_below_md' | 'touch_devices_start_paused'

const STATUS =
  'Applied at once only when the client asked about the look of the cabinet in their message of this turn; otherwise the client gets a card with «Применить». Never say it is already done.'

const refusal = (error: unknown): McpAppearanceAnswer => {
  if (isDomainError(error)) return { ok: false, code: error.code, message: error.message }
  throw error
}

const invalid = (error: z.ZodError): McpAppearanceAnswer => ({
  ok: false,
  code: 'APPEARANCE_INVALID',
  message: appearanceInvalidMessage(error),
})

const off: McpAppearanceAnswer = {
  ok: false,
  code: 'APPEARANCE_OFF',
  message: 'The look of the cabinet is not changed by the agent in this chat',
}

/** The roles of a scheme the agent is told: the main ones, as the cabinet shows them. */
const inEffectOf = (scheme: ResolvedScheme) => ({
  background: scheme.background,
  surface: scheme.surface,
  text: scheme.text,
  accent: scheme.accent,
  accentText: scheme.accentText,
  highlight: scheme.highlight,
})

const inEffect = (resolved: ResolvedAppearance) => ({
  light: inEffectOf(resolved.light),
  dark: inEffectOf(resolved.dark),
})

/** The background in a word: its kind, and the living one, the pattern or the picture. */
const backgroundOf = (background: AppearanceBackground | null | undefined) => {
  if (!background) return { kind: 'solid' as const }
  switch (background.kind) {
    case 'motion':
      return { kind: background.kind, preset: background.preset }
    case 'pattern':
      return { kind: background.kind, pattern: background.pattern }
    case 'image':
      return { kind: background.kind, imageId: background.imageId }
    default:
      return { kind: background.kind }
  }
}

/** Where a look shows otherwise than on a wide screen (§B.3, §B.4). */
function notesOf(resolved: ResolvedAppearance): AppearanceNote[] {
  const notes: AppearanceNote[] = []
  if (resolved.background.kind === 'motion')
    notes.push('moving_background_wide_screens_only', 'touch_devices_start_paused')
  if (resolved.background.kind === 'image') notes.push('image_hidden_below_md')
  return notes
}

type Images = Map<string, { swatches: string[]; average: string }>
const imagesMapOf = (rows: readonly AppearanceImageRow[]): Images =>
  new Map(rows.map((row) => [row.id, { swatches: row.swatches, average: row.average }]))

export class McpAppearanceService {
  readonly #store: McpAppearanceStore

  constructor(deps: { store: McpAppearanceStore }) {
    this.#store = deps.store
  }

  /** The author whose look this turn reads and changes; null — the family is not this turn's. */
  #author(access: McpTurnAccess): string | null {
    const appearance = access.appearance ?? null
    return appearanceToolsOffered({
      authorId: appearance?.userId ?? null,
      agentMayChange: appearance?.agentMayChange ?? false,
      unattended: access.unattended === true,
    })
      ? appearance!.userId
      : null
  }

  /** The refusal of a turn that may not touch the look: nobody watches, or no author allows it. */
  #closed(access: McpTurnAccess): McpAppearanceAnswer {
    return access.unattended === true ? { ok: false, ...MCP_UNATTENDED_REFUSAL } : off
  }

  async get(access: McpTurnAccess, args: unknown = {}): Promise<McpAppearanceAnswer> {
    const parsed = appearanceGetArgumentsSchema.safeParse(args ?? {})
    if (!parsed.success) return invalid(parsed.error)
    const userId = this.#author(access)
    if (userId === null) return this.#closed(access)
    try {
      const [current, images, earlier] = await Promise.all([
        this.#store.appearance(userId),
        this.#store.images(userId),
        this.#store.turnRequests({ taskId: access.taskId, turnNo: access.turn }),
      ])
      const look = appearanceLookOf(current.spec)
      const resolved = resolveAppearance(current.spec, { images: imagesMapOf(images) })
      const include = new Set(parsed.data.include ?? [])
      return {
        ok: true,
        value: {
          version: current.version,
          scheme: look.scheme,
          preset: look.preset,
          colors: look.colors,
          inEffect: inEffect(resolved),
          text: look.text,
          shape: look.shape,
          focus: look.focus,
          motion: look.motion,
          chat: look.chat,
          frame: look.frame,
          // Whole, every field of it: `appearance_set` replaces the background, so the agent that
          // changes one field keeps the others only when it sees them (plan 109, §K). A checked
          // spec value: ids, hex, numbers and a uuid, no text.
          background: look.background ?? { kind: 'solid' as const },
          limits: {
            changesPerTurn: appearanceLimits.changesPerTurn,
            changesLeft: Math.max(0, appearanceLimits.changesPerTurn - earlier.length),
          },
          ...(include.has('presets')
            ? {
                presets: appearancePresetIds.map((id) => {
                  const preset = appearancePresets[id]
                  return {
                    id,
                    name: preset.name,
                    scheme: preset.scheme,
                    background: backgroundOf(preset.fragment.background),
                  }
                }),
              }
            : {}),
          ...(include.has('catalog') ? { catalog: appearanceAgentCatalog() } : {}),
          ...(include.has('images')
            ? {
                images: images.map((image) => ({
                  id: image.id,
                  swatches: image.swatches.slice(0, appearanceLimits.swatches),
                  addedAt: image.createdAt.toISOString(),
                })),
              }
            : {}),
        },
      }
    } catch (error) {
      return refusal(error)
    }
  }

  async check(access: McpTurnAccess, args: unknown): Promise<McpAppearanceAnswer> {
    const parsed = appearanceCheckArgumentsSchema.safeParse(args)
    if (!parsed.success) return invalid(parsed.error)
    const userId = this.#author(access)
    if (userId === null) return this.#closed(access)
    try {
      const [current, rows] = await Promise.all([
        this.#store.appearance(userId),
        this.#store.images(userId),
      ])
      const images = imagesMapOf(rows)
      const tried = applyAppearanceChanges(current.spec, parsed.data.changes, { images })
      const resolved = resolveAppearance(tried, { images })
      return {
        ok: true,
        value: {
          ok: true,
          inEffect: inEffect(resolved),
          adjustments: resolved.adjustments,
          notes: notesOf(resolved),
        },
      }
    } catch (error) {
      return refusal(error)
    }
  }

  async set(access: McpTurnAccess, args: unknown): Promise<McpAppearanceAnswer> {
    const parsed = appearanceSetArgumentsSchema.safeParse(args)
    if (!parsed.success) return invalid(parsed.error)
    const changes: AppearanceChanges = parsed.data.changes
    return this.#reserve(access, { kind: 'set', changes })
  }

  async reset(access: McpTurnAccess, args: unknown = {}): Promise<McpAppearanceAnswer> {
    const parsed = appearanceResetArgumentsSchema.safeParse(args ?? {})
    if (!parsed.success) return invalid(parsed.error)
    const { parts } = parsed.data
    return this.#reserve(access, { kind: 'reset', ...(parts ? { parts } : {}) })
  }

  /**
   * Checks a request against the author's look and pictures now, tries it over the look with what
   * the turn reserved before, and reserves it (§C.3, step 1).
   */
  async #reserve(access: McpTurnAccess, request: AppearanceRequest): Promise<McpAppearanceAnswer> {
    const userId = this.#author(access)
    if (userId === null) return this.#closed(access)
    try {
      const [current, rows, earlier] = await Promise.all([
        this.#store.appearance(userId),
        this.#store.images(userId),
        this.#store.turnRequests({ taskId: access.taskId, turnNo: access.turn }),
      ])
      // Five a turn (Оф19): told before anything is tried; the reservation holds it under its lock.
      if (earlier.length >= appearanceLimits.changesPerTurn) throw appearanceTurnLimit()
      const images = imagesMapOf(rows)
      // The request alone over the look now: a picture not the author's, or a look that is not one,
      // is refused here and never reserved.
      const alone = applyAppearanceRequests(current.spec, [request], { images })
      const tried = this.#withEarlier(current.spec, earlier, request, images) ?? alone
      const resolved = resolveAppearance(tried, { images })
      const { changeId, count } = await this.#store.reserve({
        taskId: access.taskId,
        turnNo: access.turn,
        userId,
        request,
      })
      return {
        ok: true,
        value: {
          ok: true,
          reservedId: changeId,
          appliesWhen: 'when this turn ends',
          status: STATUS,
          inEffect: inEffect(resolved),
          adjustments: resolved.adjustments,
          notes: notesOf(resolved),
          changesLeft: Math.max(0, appearanceLimits.changesPerTurn - count),
        },
      }
    } catch (error) {
      return refusal(error)
    }
  }

  /** The turn's earlier requests and this one over the look now; null — they no longer fold. */
  #withEarlier(
    spec: AppearanceSpec,
    earlier: readonly AppearanceRequest[],
    request: AppearanceRequest,
    images: Images,
  ): AppearanceSpec | null {
    if (earlier.length === 0) return null
    try {
      return applyAppearanceRequests(spec, [...earlier, request], { images })
    } catch {
      return null
    }
  }
}
