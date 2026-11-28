import { describe, expect, it, vi } from 'vitest'

import type { McpTurnAccess } from '../access/mcp-access.ts'
import type { McpWebSearchConfig } from '../config/config.ts'
import type { WebSearchOutcome } from './yandex-search.ts'
import { McpWebSearchService, webSearchResultHashes } from './web-search.ts'
import type { WebSearchReservation, WebSearchStore } from './web-search-store.ts'

const scope = {
  keyId: '01960000-0000-7000-8000-000000000001',
  taskId: '01960000-0000-7000-8000-000000000002',
  workspaceId: '01960000-0000-7000-8000-000000000003',
  sessionId: 'synthetic',
  turn: 1,
  firstEpoch: 1,
  epoch: 1,
  requirements: { repository: false, browser: false },
} satisfies McpTurnAccess
const apiKey = 'synthetic-yandex-key-0123456789'
const credentials = { apiKey, folderId: 'b1gsynthetic000folder' }
const config: McpWebSearchConfig = { timeoutMs: 1000, limits: { turn: 3, serviceMonth: 5000 } }
const query = 'secret-looking query words'

function service(
  reservation: WebSearchReservation,
  outcome?: WebSearchOutcome,
  key: typeof credentials | null = credentials,
  turn = true,
) {
  const store: WebSearchStore = {
    reserve: vi.fn(async () => reservation),
    finish: vi.fn(async () => undefined),
    refuseBusy: vi.fn(async () => undefined),
  }
  const search = vi.fn(async () => outcome ?? { status: 'ok' as const, results: [] })
  const log = vi.fn<(line: string) => void>()
  let clock = 0
  const now = () => (clock += 120)
  const web = new McpWebSearchService({
    store,
    config,
    key: { read: async () => key },
    search,
    pacer: { wait: async () => turn },
    log,
    now,
  })
  return { store, search, log, web }
}

const usage = { turn: 1, workspaceMonth: 10, serviceMonth: 100 }

describe('McpWebSearchService', () => {
  it('refuses, uncounted, while there is no key in Vault', async () => {
    const { web, search, store, log } = service(
      { reserved: true, id: 'call-1', usage },
      undefined,
      null,
    )
    await expect(web.search(scope, query)).resolves.toMatchObject({
      ok: false,
      code: 'SEARCH_UNAVAILABLE',
    })
    expect(store.reserve).not.toHaveBeenCalled()
    expect(search).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('web_search status=refused reason=no_key')
  })

  it.each([
    ['turn_limit', 'SEARCH_TURN_LIMIT'],
    ['service_limit', 'SEARCH_SERVICE_LIMIT'],
    ['no_credits', 'SEARCH_NO_CREDITS'],
    ['unavailable', 'SEARCH_UNAVAILABLE'],
  ] as const)('refuses before the request leaves when the store says %s', async (refusal, code) => {
    const { web, search, store, log } = service({ reserved: false, refusal, usage })
    const answer = await web.search(scope, query)
    expect(answer).toMatchObject({ ok: false, code })
    expect(search).not.toHaveBeenCalled()
    expect(store.finish).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.stringContaining(`status=refused reason=${refusal}`))
  })

  it('passes the limits to the store and the key of Vault to the request, and records how the call ended', async () => {
    const results = [{ title: 'T', url: 'https://developer.wordpress.org/', excerpts: ['e'] }]
    const { web, search, store, log } = service(
      { reserved: true, id: 'call-1', usage },
      { status: 'ok', results },
    )
    // usage counts the calls before this one: 1 before, this is the 2nd of 3.
    await expect(web.search(scope, query)).resolves.toEqual({ ok: true, results, searchesLeft: 1 })
    expect(store.reserve).toHaveBeenCalledWith(scope, config.limits)
    expect(search).toHaveBeenCalledWith(query, { credentials, timeoutMs: 1000 })
    // The sha256 of each result address, normalised (plan 102, finding B): no phrase, no excerpt.
    expect(store.finish).toHaveBeenCalledWith('call-1', 'ok', 120, [
      '6ef868b67b60343df5a734a4f519c7b9acb6329d88d41439abe2897c284c5707',
    ])
    expect(log).toHaveBeenCalledWith(
      'web_search status=ok latency_ms=120 results=1 turn_calls=2 workspace_month=11 service_month=101',
    )
  })

  it('hashes each result address once in its normalised form, and nothing else (plan 102, finding B)', () => {
    const hashes = webSearchResultHashes([
      { url: 'https://www.example.ru/prices/' },
      { url: 'http://example.ru/prices#top' },
      { url: 'https://example.ru/contacts' },
      { url: 'not an address' },
    ])
    expect(hashes).toHaveLength(2)
    for (const hash of hashes) expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hashes.join()).not.toContain('example')
  })

  it('never says fewer than none are left', async () => {
    const { web } = service(
      { reserved: true, id: 'call-1', usage: { ...usage, turn: 5 } },
      { status: 'ok', results: [] },
    )
    await expect(web.search(scope, query)).resolves.toMatchObject({ searchesLeft: 0 })
  })

  it('names the limit of the turn when it is used and never sends the agent to guess', async () => {
    const { web } = service({ reserved: false, refusal: 'turn_limit', usage })
    const answer = await web.search(scope, query)
    if (answer.ok) throw new Error('expected a refusal')
    expect(answer.message).toContain('All 3 searches of this turn are used.')
    expect(answer.message).toContain('in the next message, which has 3 new searches')
    expect(answer.message).not.toContain('known address')
  })

  it.each([['turn_limit'], ['service_limit']] as const)(
    'tells the agent what to do without searches when the store says %s',
    async (refusal) => {
      const { web } = service({ reserved: false, refusal, usage })
      const answer = await web.search(scope, query)
      if (answer.ok) throw new Error('expected a refusal')
      expect(answer.message).toContain('from the results, from the client or from pages you read')
      expect(answer.message).toContain('an address you only remember gets one try')
      expect(answer.message).toMatch(
        /Never open a search engine .* with read_page, webfetch or the browser/,
      )
      expect(answer.message).toContain('«не проверено»')
      expect(answer.message).toContain('client_message')
    },
  )

  it.each([
    ['timeout', 'SEARCH_TIMEOUT'],
    ['rate_limited', 'SEARCH_RATE_LIMITED'],
    ['quota_exhausted', 'SEARCH_QUOTA_EXHAUSTED'],
    ['failed', 'SEARCH_FAILED'],
  ] as const)('tells the agent %s as a fixed code it can go on from', async (status, code) => {
    const { web, store } = service(
      { reserved: true, id: 'call-1', usage },
      { status, httpStatus: 429 },
    )
    const answer = await web.search(scope, query)
    expect(answer).toMatchObject({ ok: false, code })
    expect(answer.ok || answer.message).toMatch(/without|with what you have/)
    expect(store.finish).toHaveBeenCalledWith('call-1', status, 120, [])
    if (code === 'SEARCH_QUOTA_EXHAUSTED')
      expect(answer.ok || answer.message).toContain('an address you only remember gets one try')
  })

  it('refuses as busy, without a request and without spending a search, a call that gets no turn of the quota in time', async () => {
    const { web, search, store, log } = service(
      { reserved: true, id: 'call-1', usage },
      undefined,
      credentials,
      false,
    )
    await expect(web.search(scope, query)).resolves.toMatchObject({
      ok: false,
      code: 'SEARCH_RATE_LIMITED',
    })
    expect(search).not.toHaveBeenCalled()
    // The reserved row becomes a refusal that no limit counts (plan 102, И6; ВЯ3).
    expect(store.refuseBusy).toHaveBeenCalledWith('call-1')
    expect(store.finish).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(
      `web_search status=refused reason=busy latency_ms=120 turn_calls=${usage.turn} workspace_month=${usage.workspaceMonth} service_month=${usage.serviceMonth}`,
    )
  })

  it('still answers busy when the busy refusal cannot be written', async () => {
    const { web, store } = service(
      { reserved: true, id: 'call-1', usage },
      undefined,
      credentials,
      false,
    )
    vi.mocked(store.refuseBusy).mockRejectedValueOnce(new Error('database is out'))
    await expect(web.search(scope, query)).resolves.toMatchObject({
      ok: false,
      code: 'SEARCH_RATE_LIMITED',
    })
  })

  it('counts a rate_limited answer of the service itself: that request left', async () => {
    const { web, store } = service(
      { reserved: true, id: 'call-1', usage },
      { status: 'rate_limited', httpStatus: 429 },
    )
    await web.search(scope, query)
    expect(store.finish).toHaveBeenCalledWith('call-1', 'rate_limited', 120, [])
    expect(store.refuseBusy).not.toHaveBeenCalled()
  })

  it('logs neither the phrase, nor the results, nor the key', async () => {
    const { web, log } = service(
      { reserved: true, id: 'call-1', usage },
      {
        status: 'ok',
        results: [{ title: 'Secret title', url: 'https://x.example/', excerpts: ['body'] }],
      },
    )
    await web.search(scope, query)
    const lines = log.mock.calls.map(([line]) => line).join('\n')
    for (const word of [query, 'Secret title', 'x.example', 'body', apiKey])
      expect(lines).not.toContain(word)
  })
})
