import {
  appearanceImagesOf,
  reserveAppearanceRequest,
  userAppearanceOf,
  type PrismaClient,
} from '@repo/db'
import { appearanceRequestSchema, type AppearanceRequest } from '@repo/domain'

import type { McpAppearanceStore } from './appearance-service.ts'

/**
 * The requests a turn reserved already (§C.3): a request the schema does not take is left out —
 * the reservation checks the whole list again under its lock.
 */
function requestsOf(value: unknown): AppearanceRequest[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    const parsed = appearanceRequestSchema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
}

/** The store of the look: the functions of @repo/db over the role's database. */
export function postgresAppearanceStore(
  db: Pick<
    PrismaClient,
    '$transaction' | 'userAppearance' | 'appearanceImage' | 'appearanceChange'
  >,
): McpAppearanceStore {
  return {
    appearance: (userId) => userAppearanceOf(db, userId),
    images: (userId) => appearanceImagesOf(db, userId),
    turnRequests: async ({ taskId, turnNo }) => {
      const row = await db.appearanceChange.findUnique({
        where: { taskId_turnNo: { taskId, turnNo } },
        select: { status: true, requests: true },
      })
      return row?.status === 'reserved' ? requestsOf(row.requests) : []
    },
    reserve: (input) => reserveAppearanceRequest(db, input),
  }
}
