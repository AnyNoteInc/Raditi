import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import type { McpTurnAccess } from '../access/mcp-access.ts'
import { postgresAddressOrigin } from './search-hint.ts'

const scope = {
  taskId: '01a22142-0000-7000-8000-000000000001',
  workspaceId: '01a22142-0000-7000-8000-000000000009',
  sessionId: 's1',
  firstEpoch: 1,
  turn: 3,
} as unknown as McpTurnAccess

const originOf = (row: unknown, available = true) => {
  const queries: { sql: string; values: unknown[] }[] = []
  const db = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      queries.push({ sql: strings.join('?'), values })
      if (row instanceof Error) throw row
      return [row]
    },
  } as never
  const origin = postgresAddressOrigin({
    db,
    turnLimit: 5,
    searchAvailable: async () => available,
  })
  return { origin, queries }
}

describe('postgresAddressOrigin (docs/plan/106-harness-followups.md, Н1)', () => {
  it('counts the searches left of the turn for an address neither found nor given', async () => {
    const { origin, queries } = originOf({ used: 2, found: false, given: false })
    expect(await origin(scope, new URL('https://www.Site.example/Path/?q=1'))).toEqual({
      known: false,
      searchesLeft: 3,
    })
    const [query] = queries
    // The address as the search keeps it: the sha256 of webSearchResultKey, and the key in lower
    // case for the words of the client.
    const hash = createHash('sha256').update('site.example/Path?q=1').digest('hex')
    expect(query!.values).toContain(hash)
    expect(query!.values).toContain('site.example/path?q=1')
    expect(query!.sql).toContain("status NOT LIKE 'refused%'")
    expect(query!.sql).toContain("e.type = 'feed.request'")
  })

  it('knows an address of the results or of the client', async () => {
    const url = new URL('https://site.example/a')
    expect(await originOf({ used: 1, found: true, given: false }).origin(scope, url)).toEqual({
      known: true,
    })
    expect(await originOf({ used: 0, found: false, given: true }).origin(scope, url)).toEqual({
      known: true,
    })
  })

  it('never answers fewer than zero searches', async () => {
    const { origin } = originOf({ used: 9, found: false, given: false })
    expect(await origin(scope, new URL('https://site.example/a'))).toEqual({
      known: false,
      searchesLeft: 0,
    })
  })

  it('answers nothing without the search, on an outage or a row it does not expect', async () => {
    const url = new URL('https://site.example/a')
    const off = originOf({ used: 0, found: false, given: false }, false)
    expect(await off.origin(scope, url)).toBeNull()
    expect(off.queries).toEqual([])
    expect(await originOf(new Error('down')).origin(scope, url)).toBeNull()
    expect(await originOf({ used: 'x' }).origin(scope, url)).toBeNull()
    expect(await originOf({}).origin(scope, new URL('ftp://site.example/a'))).toBeNull()
  })
})
