import { z } from 'zod'

import { appearanceLimits } from './limits.ts'
import {
  appearanceParts,
  appearancePresetIds,
  appearanceSchemes,
  backgroundInSchema,
  chatSchema,
  focusSchema,
  frameSchema,
  hexInSchema,
  motionSchema,
  shapeSchema,
  stepped,
  textSchema,
} from './schema.ts'

// The arguments of the agent's tools of the look (docs/plan/109-appearance.md, §C.2). Colours come
// as `#RRGGBB` in any case and are stored lowercase; everything else is a value of the catalog.
// There are no `roles`: the agent never overrides a single role (Оф18). mcp builds the JSON
// schema of a tool with `io: 'input'`.

/** What one `appearance_set` changes: only what is given. */
export const appearanceChangesSchema = z
  .strictObject({
    // Applied first: a ready look replaces the look, the rest lies over it.
    preset: z.enum(appearancePresetIds).optional(),
    scheme: z.enum(appearanceSchemes).optional(),
    colors: z
      .strictObject({
        accent: hexInSchema.optional(),
        highlight: hexInSchema.optional(),
        neutral: hexInSchema.optional(),
        tint: stepped(0, 1.5, 0.05).optional(),
        contrast: z.enum(['standard', 'high']).optional(),
      })
      .optional(),
    // «Как на моём сайте»: the colours of a site or a logo, the most used first.
    colorsFrom: z
      .strictObject({
        colours: z
          .array(z.strictObject({ hex: hexInSchema, weight: z.number().min(0).max(1).optional() }))
          .min(1)
          .max(12),
      })
      .optional(),
    // One of the client's uploaded background pictures.
    colorsFromImage: z.uuid().optional(),
    text: textSchema.optional(),
    shape: shapeSchema.optional(),
    focus: focusSchema.optional(),
    motion: motionSchema.optional(),
    chat: chatSchema.optional(),
    frame: frameSchema.optional(),
    // Replaces the background whole.
    background: backgroundInSchema.optional(),
  })
  .refine((changes) => Object.keys(changes).length > 0, { message: 'nothing to change' })
export type AppearanceChanges = z.output<typeof appearanceChangesSchema>

export const appearanceGetArgumentsSchema = z.strictObject({
  include: z
    .array(z.enum(['presets', 'catalog', 'images']))
    .max(3)
    .optional(),
})
export const appearanceCheckArgumentsSchema = z.strictObject({ changes: appearanceChangesSchema })
export const appearanceSetArgumentsSchema = z.strictObject({ changes: appearanceChangesSchema })
export const appearanceResetArgumentsSchema = z.strictObject({
  // Absent: everything.
  parts: z.array(z.enum(appearanceParts)).min(1).max(9).optional(),
})

/** A request of a turn as `appearance_changes.requests` keeps it (§C.3). */
export const appearanceRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('set'), changes: appearanceChangesSchema }),
  z.strictObject({
    kind: z.literal('reset'),
    parts: z.array(z.enum(appearanceParts)).min(1).max(9).optional(),
  }),
])
export type AppearanceRequest = z.output<typeof appearanceRequestSchema>

const utf8Bytes = (value: string) => new TextEncoder().encode(value).byteLength

/** The requests of one turn: 1 to 5, at most 32 KiB together. */
export const appearanceRequestsSchema = z
  .array(appearanceRequestSchema)
  .min(1)
  .max(appearanceLimits.changesPerTurn)
  .refine((requests) => utf8Bytes(JSON.stringify(requests)) <= appearanceLimits.requestsBytes, {
    message: 'the requests take more than 32 KiB',
  })
