import { appearanceChangeStatuses } from '@repo/db'
import {
  appearanceAreas,
  appearanceChangeReasons,
  appearanceLimits,
  appearanceParts,
  appearanceSpecSchema,
  hexSchema,
} from '@repo/domain'
import { z } from 'zod'

import {
  appearanceSpecInputSchema,
  applyProposal,
  applyTheme,
  currentAppearance,
  declineProposal,
  listImages,
  listThemes,
  readChanges,
  removeImage,
  removeTheme,
  renameTheme,
  resetAppearance,
  revertChange,
  saveAppearance,
  saveTheme,
  setAgentAccess,
} from '../services/appearance.ts'
import { consentedProcedure, router } from '../trpc.ts'

// «Оформление» of the cabinet (docs/plan/109-appearance.md, §E.6): the look of the user's account,
// «Мои оформления», the background pictures and the cards of the agent's changes. Every procedure
// is consented and keyed by the session's user; refusals are `APPEARANCE_*` of the domain.

const version = z.number().int().min(0).max(2_147_483_647)
const id = z.uuid()
const themeName = z.string().trim().min(1).max(40)
const done = z.strictObject({})
const versionOut = z.strictObject({ version })
const iso = z.string()

const currentOut = z.strictObject({
  version,
  spec: appearanceSpecSchema,
  agentMayChange: z.boolean(),
  updatedBy: z.enum(['user', 'agent']).nullable(),
  updatedAt: iso.nullable(),
  themeId: z.uuid().nullable(),
})

const themesRouter = router({
  list: consentedProcedure
    .output(
      z.array(z.strictObject({ id, name: z.string(), spec: appearanceSpecSchema, updatedAt: iso })),
    )
    .query(({ ctx }) => listThemes(ctx.prisma, ctx.user.id)),

  save: consentedProcedure
    .input(z.strictObject({ name: themeName, spec: appearanceSpecInputSchema }))
    .output(z.strictObject({ id }))
    .mutation(({ ctx, input }) => saveTheme(ctx.prisma, ctx.user.id, input)),

  rename: consentedProcedure
    .input(z.strictObject({ id, name: themeName }))
    .output(done)
    .mutation(async ({ ctx, input }) => {
      await renameTheme(ctx.prisma, ctx.user.id, input)
      return {}
    }),

  remove: consentedProcedure
    .input(z.strictObject({ id }))
    .output(done)
    .mutation(async ({ ctx, input }) => {
      await removeTheme(ctx.prisma, ctx.user.id, input)
      return {}
    }),

  // `apply` is a reserved word of tRPC's routers (its proxies): the plan's `themes.apply`.
  applySaved: consentedProcedure
    .input(z.strictObject({ id, expectedVersion: version }))
    .output(versionOut)
    .mutation(({ ctx, input }) => applyTheme(ctx.prisma, ctx.user.id, input)),
})

const imagesRouter = router({
  list: consentedProcedure
    .output(
      z.array(
        z.strictObject({
          id,
          url: z.string(),
          width: z.number().int(),
          height: z.number().int(),
          // Stored by the picture's processing; checked here too, so no consumer gets a free string.
          swatches: z.array(hexSchema).max(appearanceLimits.swatches),
          average: hexSchema,
          createdAt: iso,
        }),
      ),
    )
    .query(({ ctx }) => listImages(ctx.prisma, ctx.user.id)),

  remove: consentedProcedure
    .input(z.strictObject({ id }))
    .output(done)
    .mutation(async ({ ctx, input }) => {
      const chat = ctx.chat
      await removeImage(ctx.prisma, ctx.user.id, input, chat ? () => chat.storage() : null)
      return {}
    }),
})

export const appearanceRouter = router({
  current: consentedProcedure
    .output(currentOut)
    .query(({ ctx }) => currentAppearance(ctx.prisma, ctx.user.id)),

  save: consentedProcedure
    .input(z.strictObject({ spec: appearanceSpecInputSchema, expectedVersion: version }))
    .output(versionOut)
    .mutation(({ ctx, input }) => saveAppearance(ctx.prisma, ctx.user.id, input)),

  reset: consentedProcedure
    .input(
      z.strictObject({
        expectedVersion: version,
        parts: z.array(z.enum(appearanceParts)).min(1).max(appearanceParts.length).optional(),
      }),
    )
    .output(versionOut)
    .mutation(({ ctx, input }) => resetAppearance(ctx.prisma, ctx.user.id, input)),

  setAgentAccess: consentedProcedure
    .input(z.strictObject({ allowed: z.boolean() }))
    .output(z.strictObject({ allowed: z.boolean(), version }))
    .mutation(({ ctx, input }) => setAgentAccess(ctx.prisma, ctx.user.id, input.allowed)),

  themes: themesRouter,
  images: imagesRouter,

  changes: consentedProcedure
    .input(z.strictObject({ ids: z.array(id).max(appearanceLimits.changesRead) }))
    .output(
      z.array(
        z.strictObject({
          id,
          status: z.enum(appearanceChangeStatuses),
          reason: z.enum(appearanceChangeReasons).nullable(),
          areas: z.array(z.enum(appearanceAreas)),
          current: z.boolean(),
          preview: appearanceSpecSchema.nullable(),
        }),
      ),
    )
    .query(({ ctx, input }) => readChanges(ctx.prisma, ctx.user.id, input.ids)),

  applyProposal: consentedProcedure
    .input(z.strictObject({ changeId: id }))
    .output(versionOut)
    .mutation(({ ctx, input }) => applyProposal(ctx.prisma, ctx.user.id, input.changeId)),

  decline: consentedProcedure
    .input(z.strictObject({ changeId: id }))
    .output(done)
    .mutation(async ({ ctx, input }) => {
      await declineProposal(ctx.prisma, ctx.user.id, input.changeId)
      return {}
    }),

  revert: consentedProcedure
    .input(z.strictObject({ changeId: id, force: z.boolean().optional() }))
    .output(versionOut)
    .mutation(({ ctx, input }) => revertChange(ctx.prisma, ctx.user.id, input)),
})
