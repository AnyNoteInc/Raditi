import { createHash } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { webSearchResultKey } from '@repo/domain'
import { errorMessage } from '@repo/observability'

import type { McpTurnAccess } from '../access/mcp-access.ts'
import type { McpWebSearchConfig } from '../config/config.ts'
import {
  RequestPacer,
  yandexSearch,
  type WebSearchOptions,
  type WebSearchOutcome,
  type WebSearchResult,
} from './yandex-search.ts'
import type { WebSearchKey } from '../access/web-search-key.ts'
import type { WebSearchRefusal, WebSearchStore } from './web-search-store.ts'

/**
 * What the agent does without a search (docs/plan/101-harness-reliability.md, Б2): it never guesses
 * addresses and never turns a search engine's pages into a search of its own.
 */
const withoutSearch =
  'Go on with what you have: open with read_page (or webfetch) addresses from the results, from the client or from pages you read; ' +
  'an address you only remember gets one try, and when it fails never try variants of it (another document number, id or path). ' +
  'Never open a search engine (Google, Yandex, Bing, DuckDuckGo and the like) with read_page, webfetch or the browser: they answer the platform with a CAPTCHA or an empty page. ' +
  'A fact you could not read at its source: leave it out or mark it «не проверено», and say so in client_message.'

/**
 * What the agent is told when a search gives nothing: a fixed code and what to do instead; `turn`
 * is the limit of searches a turn.
 */
export const webSearchRefusals = {
  SEARCH_TURN_LIMIT: (turn: number) =>
    `All ${turn} searches of this turn are used. ${withoutSearch} Offer the client to go on in the next message, which has ${turn} new searches.`,
  SEARCH_NO_CREDITS: () =>
    'The client has no credits for this turn, so there is no search. Go on without it.',
  SEARCH_SERVICE_LIMIT: () => `The search of the platform is used up this month. ${withoutSearch}`,
  SEARCH_TIMEOUT: () =>
    'The search did not answer in time. You may try once more with a shorter phrase, or go on without it.',
  SEARCH_RATE_LIMITED: () =>
    'The search service is busy now. Go on without a search, or try again later in this turn.',
  SEARCH_QUOTA_EXHAUSTED: () => `The search service has no quota left. ${withoutSearch}`,
  SEARCH_FAILED: () => 'The search failed. Go on without it.',
  SEARCH_UNAVAILABLE: () => 'The search is not available for this turn now. Go on without it.',
} as const satisfies Record<string, (turn: number) => string>
export type WebSearchRefusalCode = keyof typeof webSearchRefusals

const refusalCodes: Record<WebSearchRefusal, WebSearchRefusalCode> = {
  turn_limit: 'SEARCH_TURN_LIMIT',
  no_credits: 'SEARCH_NO_CREDITS',
  service_limit: 'SEARCH_SERVICE_LIMIT',
  unavailable: 'SEARCH_UNAVAILABLE',
}
const outcomeCodes: Record<Exclude<WebSearchOutcome['status'], 'ok'>, WebSearchRefusalCode> = {
  timeout: 'SEARCH_TIMEOUT',
  rate_limited: 'SEARCH_RATE_LIMITED',
  quota_exhausted: 'SEARCH_QUOTA_EXHAUSTED',
  failed: 'SEARCH_FAILED',
}

export type WebSearchAnswer =
  /** searchesLeft: how many searches the turn has after this one. */
  | { ok: true; results: WebSearchResult[]; searchesLeft: number }
  | { ok: false; code: WebSearchRefusalCode; message: string }

export interface McpWebSearchDeps {
  store: WebSearchStore
  config: McpWebSearchConfig
  /** The access in Vault; none — the call is refused before it is counted. */
  key: Pick<WebSearchKey, 'read'>
  /** The request to the service; a test passes its own. */
  search?: (query: string, options: WebSearchOptions) => Promise<WebSearchOutcome>
  /** Spaces the requests of this process to the quota of the service; a test passes its own. */
  pacer?: Pick<RequestPacer, 'wait'>
  now?: () => number
  log?: (line: string) => void
}

/**
 * `raditi_search_web`: the key is read from Vault, the limits are taken before the request leaves
 * (`WebSearchStore.reserve`), then one request to Yandex Search API, in its turn among the requests
 * of this process (the folder's quota is one a second). The log line of a call names its status,
 * how long it took and the counts, never the phrase, the results or the key.
 */
export class McpWebSearchService {
  readonly #logger = new Logger('McpWebSearch')
  readonly #search: NonNullable<McpWebSearchDeps['search']>
  readonly #pacer: Pick<RequestPacer, 'wait'>
  readonly #now: () => number
  readonly #log: (line: string) => void

  constructor(private readonly deps: McpWebSearchDeps) {
    this.#search = deps.search ?? yandexSearch
    this.#pacer = deps.pacer ?? new RequestPacer()
    this.#now = deps.now ?? (() => performance.now())
    this.#log = deps.log ?? ((line) => this.#logger.log(line))
  }

  async search(scope: McpTurnAccess, query: string): Promise<WebSearchAnswer> {
    const { config, store } = this.deps
    const credentials = await this.deps.key.read()
    if (credentials === null) {
      this.#log('web_search status=refused reason=no_key')
      return this.#refusal('SEARCH_UNAVAILABLE')
    }
    const reservation = await store.reserve(scope, config.limits)
    if (!reservation.reserved) {
      const code = refusalCodes[reservation.refusal]
      this.#log(
        `web_search status=refused reason=${reservation.refusal}${counts(reservation.usage)}`,
      )
      return this.#refusal(code)
    }
    const started = this.#now()
    // The wait for a turn counts toward the time of the call; one that cannot get a turn in time is
    // refused as busy, the way the service would refuse it — but it never left, so it spends no
    // search of the turn or of the month (plan 102, И6; plan 101, ВЯ3)
    const turn = await this.#pacer.wait(config.timeoutMs / 2)
    if (!turn) {
      try {
        await store.refuseBusy(reservation.id)
      } catch (error) {
        this.#logger.warn(`web_search busy refusal was not recorded: ${errorMessage(error)}`)
      }
      this.#log(
        `web_search status=refused reason=busy latency_ms=${Math.round(this.#now() - started)}${counts(reservation.usage)}`,
      )
      return this.#refusal('SEARCH_RATE_LIMITED')
    }
    const outcome = await this.#search(query, { credentials, timeoutMs: config.timeoutMs })
    const latencyMs = Math.round(this.#now() - started)
    try {
      await store.finish(
        reservation.id,
        outcome.status,
        latencyMs,
        outcome.status === 'ok' ? webSearchResultHashes(outcome.results) : [],
      )
    } catch (error) {
      this.#logger.warn(`web_search finish was not recorded: ${errorMessage(error)}`)
    }
    const used = { ...reservation.usage, turn: reservation.usage.turn + 1 }
    const http = outcome.status !== 'ok' && outcome.httpStatus ? ` http=${outcome.httpStatus}` : ''
    const results = outcome.status === 'ok' ? ` results=${outcome.results.length}` : ''
    this.#log(
      `web_search status=${outcome.status}${http} latency_ms=${latencyMs}${results}${counts({
        turn: used.turn,
        workspaceMonth: used.workspaceMonth + 1,
        serviceMonth: used.serviceMonth + 1,
      })}`,
    )
    return outcome.status === 'ok'
      ? {
          ok: true,
          results: outcome.results,
          searchesLeft: Math.max(0, config.limits.turn - used.turn),
        }
      : this.#refusal(outcomeCodes[outcome.status])
  }

  #refusal(code: WebSearchRefusalCode): WebSearchAnswer {
    return { ok: false, code, message: webSearchRefusals[code](this.deps.config.limits.turn) }
  }
}

/**
 * The sha256 (hex) of each result address in the form of `webSearchResultKey` (plan 102, finding
 * B; spec ВП4 as changed by default in plan 102): core tells a link of the answer «known from the
 * results» only when it is among them. Hashes of public addresses: no phrase, no excerpt.
 */
export function webSearchResultHashes(results: readonly Pick<WebSearchResult, 'url'>[]): string[] {
  const hashes = new Set<string>()
  for (const result of results) {
    const key = webSearchResultKey(result.url)
    if (key !== null) hashes.add(createHash('sha256').update(key).digest('hex'))
  }
  return [...hashes]
}

const counts = (usage?: { turn: number; workspaceMonth: number; serviceMonth: number }) =>
  usage
    ? ` turn_calls=${usage.turn} workspace_month=${usage.workspaceMonth} service_month=${usage.serviceMonth}`
    : ''
