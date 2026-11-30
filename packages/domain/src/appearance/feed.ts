import { z } from 'zod'

import {
  appearancePresetIds,
  appearanceSchemes,
  backgroundKinds,
  hexSchema,
  motionPresetIds,
  patternIds,
} from './schema.ts'

// The card of a change of the look in the chat (docs/plan/109-appearance.md, §C.4): what the end of
// a pass did with the requests the agent reserved. No free text of the agent: the platform builds
// every word of the card from these enums (`appearanceChangeLabel`).

export const appearanceAreas = [
  'preset',
  'scheme',
  'colors',
  'text',
  'shape',
  'focus',
  'motion',
  'chat',
  'frame',
  'background',
  'reset',
] as const
export type AppearanceArea = (typeof appearanceAreas)[number]

export const appearanceChangeOutcomes = ['applied', 'proposed', 'left'] as const
export type AppearanceChangeOutcome = (typeof appearanceChangeOutcomes)[number]

/**
 * Why a change did not apply at once: `not_asked` — the author did not ask about the look in this
 * pass (a proposal); `other_person`, `failed`, `invalid`, `image_gone`, `off` — it was left.
 */
export const appearanceChangeReasons = [
  'not_asked',
  'other_person',
  'failed',
  'invalid',
  'image_gone',
  'off',
] as const
export type AppearanceChangeReason = (typeof appearanceChangeReasons)[number]

/** `feed.appearance_change` v1. */
export const feedAppearanceChangePayloadSchema = z.strictObject({
  v: z.literal(1),
  changeId: z.uuid(),
  outcome: z.enum(appearanceChangeOutcomes),
  reason: z.enum(appearanceChangeReasons).optional(),
  areas: z.array(z.enum(appearanceAreas)).max(11),
  preset: z.enum(appearancePresetIds).nullable(),
  // When it changed.
  scheme: z.enum(appearanceSchemes).nullable(),
  background: z
    .strictObject({
      kind: z.enum(backgroundKinds),
      preset: z.enum(motionPresetIds).optional(),
      pattern: z.enum(patternIds).optional(),
    })
    .nullable(),
  // After: background, surface, accent, text.
  swatches: z
    .strictObject({ light: z.array(hexSchema).length(4), dark: z.array(hexSchema).length(4) })
    .nullable(),
  adjusted: z.number().int().min(0).max(64),
})
export type FeedAppearanceChangePayload = z.infer<typeof feedAppearanceChangePayloadSchema>
