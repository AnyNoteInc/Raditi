import { createHash } from 'node:crypto'

import type { PrismaClient } from '@repo/db'
import { webSearchResultKey } from '@repo/domain'
import { z } from 'zod'

import type { McpTurnAccess } from '../access/mcp-access.ts'

/**
 * Where an address the reader could not read came from (docs/plan/103-harness-followups.md, Н1,
 * НР1): `known` — the results of a search of this turn or the client's request had it; otherwise
 * the agent remembered it, and `searchesLeft` is how many searches the turn still has.
 */
export type AddressOrigin = { known: true } | { known: false; searchesLeft: number }

/** Null — not known now (no search for the platform, the database out): the plain refusal stands. */
export type AddressOriginOf = (scope: McpTurnAccess, address: URL) => Promise<AddressOrigin | null>

export interface PostgresAddressOriginDeps {
  db: Pick<PrismaClient, '$queryRaw'>
  /** The limit of searches a turn (`WEB_SEARCH_TURN_LIMIT`). */
  turnLimit: number
  /** Whether the platform's search is offered now (its access is in Vault). */
  searchAvailable: () => Promise<boolean>
}

const rowSchema = z.object({
  used: z.number().int().min(0),
  found: z.boolean(),
  given: z.boolean(),
})

/**
 * The origin of an address from PostgreSQL, read by this section itself: the counts of the search
 * (`web_search_calls`) are the search section's, which no folder of the reader imports
 * (mcp-profiles-apart). A row of a refusal (`refused_*`) counts toward no search, as the search
 * store counts. The address is compared as the search keeps it — the sha256 of
 * `webSearchResultKey` among the result hashes of an `ok` call of this turn — and with the
 * requests of the chat as words (`feed.request`, the key in lower case found in the text): an
 * address the client wrote is the client's source. Only booleans and a count leave the database.
 */
export function postgresAddressOrigin(deps: PostgresAddressOriginDeps): AddressOriginOf {
  return async (scope, address) => {
    const key = webSearchResultKey(address.href)
    if (key === null) return null
    try {
      if (!(await deps.searchAvailable())) return null
      const hash = createHash('sha256').update(key).digest('hex')
      const [row] = await deps.db.$queryRaw<unknown[]>`
        SELECT
          (SELECT count(*)::int FROM web_search_calls
            WHERE task_id = ${scope.taskId}::uuid AND session_id = ${scope.sessionId}
              AND turn_no = ${scope.turn} AND first_epoch = ${scope.firstEpoch}
              AND (status IS NULL OR status NOT LIKE 'refused%')) AS used,
          EXISTS (SELECT 1 FROM web_search_calls
            WHERE task_id = ${scope.taskId}::uuid AND session_id = ${scope.sessionId}
              AND turn_no = ${scope.turn} AND first_epoch = ${scope.firstEpoch}
              AND status = 'ok' AND ${hash} = ANY(result_url_hashes)) AS found,
          EXISTS (SELECT 1 FROM task_events e
            WHERE e.task_id = ${scope.taskId}::uuid AND e.type = 'feed.request'
              AND position(${key.toLowerCase()} IN lower(e.payload->>'text')) > 0) AS given`
      const { used, found, given } = rowSchema.parse(row)
      if (found || given) return { known: true }
      return { known: false, searchesLeft: Math.max(0, deps.turnLimit - used) }
    } catch {
      return null
    }
  }
}
