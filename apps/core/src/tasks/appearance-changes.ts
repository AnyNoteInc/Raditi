import {
  appearanceImagesMapOf,
  failAppearanceChange,
  insertFeedEvent,
  settleAppearanceChange,
  sweepReservedAppearanceChanges,
  type PrismaClient,
  type SettledAppearanceChange,
} from '@repo/db'
import {
  appearanceLookOf,
  feedAppearanceChangePayloadSchema,
  isDomainError,
  resolveAppearance,
  type FeedAppearanceChangePayload,
  type ResolvedAppearance,
  type ResolvedScheme,
} from '@repo/domain'

// What a turn asked of the look of its author's cabinet (docs/plan/109-appearance.md, §C.3,
// steps 2–6, §C.4): `appearance_set` and `appearance_reset` reserved one row of
// `appearance_changes` during the turn; when the pass completed core settles it after the answer
// and the memory — applied at once when the author's own words of this pass spoke of the look
// (PassPlan.appearanceAsked), otherwise a proposal the client applies, or left with a reason. The
// row and its card `feed.appearance_change` are written in one transaction: the card has no free
// text of the agent, its swatches come from the resolver after the change. A failed or cancelled
// pass applies nothing and says so; a row no end reached is closed by the sweep without a card.

/** How long a reserved change waits for the end of its turn before the sweep closes it (§C.3). */
export const APPEARANCE_SWEEP_AFTER_MS = 2 * 60 * 60 * 1000

/** The most corrections a card counts (the schema's bound). */
const ADJUSTED_MAX = 64

export interface AppearanceChangesDependencies {
  db: Pick<PrismaClient, '$transaction' | 'taskTurn' | 'appearanceChange'>
  logger?: { log(message: string): void; warn(message: string): void }
}

/** What the pass gives the end of its turn. */
export interface AppearancePassFacts {
  /** The author's own words of the pass speak of the look (PassPlan.appearanceAsked). */
  asked: boolean
}

type Images = Awaited<ReturnType<typeof appearanceImagesMapOf>>

const swatchesOf = (scheme: ResolvedScheme): string[] => [
  scheme.background,
  scheme.surface,
  scheme.accent,
  scheme.text,
]

function backgroundOf(resolved: ResolvedAppearance): FeedAppearanceChangePayload['background'] {
  const background = resolved.background
  if (background.kind === 'motion') return { kind: 'motion', preset: background.preset }
  if (background.kind === 'pattern') return { kind: 'pattern', pattern: background.pattern }
  return { kind: background.kind }
}

/**
 * The payload of the card of a settled change (§C.4): built from the enums of the look and the
 * resolver alone. A change left gives no look: its card names only the reason.
 */
export function appearanceCardOf(
  settled: SettledAppearanceChange,
  images: Images,
): FeedAppearanceChangePayload {
  if (settled.outcome === 'left')
    return {
      v: 1,
      changeId: settled.changeId,
      outcome: 'left',
      reason: settled.reason,
      areas: [],
      preset: null,
      scheme: null,
      background: null,
      swatches: null,
      adjusted: 0,
    }
  const look = appearanceLookOf(settled.after.spec)
  const resolved = resolveAppearance(settled.after.spec, { images })
  const areas = settled.areas
  return {
    v: 1,
    changeId: settled.changeId,
    outcome: settled.outcome,
    ...(settled.outcome === 'proposed' ? { reason: 'not_asked' as const } : {}),
    areas,
    preset: areas.includes('preset') ? look.preset : null,
    scheme: areas.includes('scheme') ? look.scheme : null,
    background: backgroundOf(resolved),
    swatches: { light: swatchesOf(resolved.light), dark: swatchesOf(resolved.dark) },
    adjusted: Math.min(resolved.adjustments.length, ADJUSTED_MAX),
  }
}

/** The card of a change a failed or cancelled pass left (§C.4: «ответ агента оборвался»). */
const failedCardOf = (changeId: string): FeedAppearanceChangePayload => ({
  v: 1,
  changeId,
  outcome: 'left',
  reason: 'failed',
  areas: [],
  preset: null,
  scheme: null,
  background: null,
  swatches: null,
  adjusted: 0,
})

export class AppearanceChanges {
  readonly #deps: AppearanceChangesDependencies

  constructor(deps: AppearanceChangesDependencies) {
    this.#deps = deps
  }

  /**
   * The change of a completed pass (§C.3, step 4): settled and told in one transaction. A change
   * that cannot be settled — the database refused the row or the card — is left failed and told,
   * as after a pass that broke off. Never throws.
   */
  async apply(taskId: string, turn: number, pass: AppearancePassFacts): Promise<void> {
    const { db, logger } = this.#deps
    try {
      const turnId = await this.#turnId(taskId, turn)
      const settled = await db.$transaction(async (tx) => {
        const done = await settleAppearanceChange(tx, { taskId, turnNo: turn, asked: pass.asked })
        if (!done) return null
        const images = await appearanceImagesMapOf(tx, done.userId)
        const payload = feedAppearanceChangePayloadSchema.parse(appearanceCardOf(done, images))
        await insertFeedEvent(tx, {
          taskId,
          turnId,
          row: { type: 'feed.appearance_change', payload },
        })
        return done
      })
      if (settled)
        logger?.log(
          `appearance_changed task=${taskId} turn=${turn} outcome=${settled.outcome}${settled.reason ? ` reason=${settled.reason}` : ''}`,
        )
    } catch (error) {
      logger?.warn(
        `appearance_change_failed task=${taskId} turn=${turn} reason=${isDomainError(error) ? error.code : 'unknown'}`,
      )
      await this.fail(taskId, turn)
    }
  }

  /**
   * The change of a failed or cancelled pass (§C.3): left at once — `left/failed` — and told by
   * «Оформление не изменено: ответ агента оборвался». Never throws.
   */
  async fail(taskId: string, turn: number): Promise<void> {
    const { db, logger } = this.#deps
    try {
      const turnId = await this.#turnId(taskId, turn)
      const left = await db.$transaction(async (tx) => {
        const closed = await failAppearanceChange(tx, { taskId, turnNo: turn })
        if (!closed) return null
        await insertFeedEvent(tx, {
          taskId,
          turnId,
          row: { type: 'feed.appearance_change', payload: failedCardOf(closed.changeId) },
        })
        return closed
      })
      if (left) logger?.log(`appearance_change_left task=${taskId} turn=${turn} reason=failed`)
    } catch {
      logger?.warn(`appearance_change_fail_failed task=${taskId} turn=${turn}`)
    }
  }

  /**
   * Changes of passes that never ended — lost with their turn — reserved before `before`: left
   * failed by the sweep of core, without a card: the pass that would have told is gone. The count;
   * never throws.
   */
  async sweep(before: Date): Promise<number> {
    try {
      return (await sweepReservedAppearanceChanges(this.#deps.db, before)).length
    } catch {
      this.#deps.logger?.warn('appearance_changes_sweep_failed')
      return 0
    }
  }

  async #turnId(taskId: string, turn: number): Promise<string | null> {
    const row = await this.#deps.db.taskTurn.findFirst({
      where: { taskId, turnNo: turn },
      select: { id: true },
    })
    return row?.id ?? null
  }
}
