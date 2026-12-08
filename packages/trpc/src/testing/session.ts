import { randomUUID } from 'node:crypto'

import type { Context } from '../trpc.ts'

/** The session of a signed-in user in the context of a test: a procedure reads its user alone. */
export function sessionOf(userId: string): NonNullable<Context['session']> {
  return {
    id: randomUUID(),
    userId,
    token: `test-${randomUUID()}`,
    expiresAt: new Date('2030-01-01'),
    createdAt: new Date(),
    updatedAt: new Date(),
    ipAddress: null,
    userAgent: null,
  }
}
