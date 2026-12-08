import { afterAll } from 'vitest'

import { createPrismaClient } from './client.ts'
import type { PrismaClient } from './generated/prisma/client.ts'

/**
 * The client of a suite with PostgreSQL, quiet in the log. It connects with its first query, so a
 * suite skipped for want of a database opens nothing. It is closed after the suite: hooks run as a
 * stack, so after every `afterAll` the suite itself declares. Called in the body of a `describe`,
 * first: in a hook or a test the closing would be registered where nothing runs it.
 */
export function suiteDb(databaseUrl: string | undefined): PrismaClient {
  const db = createPrismaClient({ databaseUrl: databaseUrl ?? '', log: [] })
  afterAll(() => db.$disconnect())
  return db
}
