import { Logger } from '@nestjs/common'
import {
  readPageLimits,
  redactBrowserAddress,
  type ReadPageCode,
  type ReadPageResult,
} from '@repo/domain'

import type { McpTurnAccess } from '../access/mcp-access.ts'
import { PageFetchError, type FetchPage, type FetchedPage } from './page-fetch.ts'
import { charsetOf, decodeBody, htmlText, plainText, textPages } from './page-text.ts'
import type { AddressOriginOf } from './search-hint.ts'
import { WIKIPEDIA_FALLBACK_STATUSES, wikipediaArticle } from './wikipedia.ts'

/**
 * `raditi_read_page` (docs/plan/101-harness-reliability.md, К1, ОН18): the main text of one public
 * page, page by page. Nothing of a page is stored: every call fetches it again (the spirit of ВП4,
 * no cache of the web). The journal of a turn is one log line a call and one row of
 * `web_page_reads` (docs/plan/102-harness-eval.md, И2; written best effort) — the host, the status,
 * the bytes, the code and the time — never the path, the query or the text.
 */

/**
 * A page the reader could not read is not opened again with the fetch tool (webfetch), curl or
 * the like: a live turn of 28.11.2026 read six 404 addresses with the reader and then the same six
 * with webfetch (docs/plan/102-harness-eval.md, finding A). PAGE_EMPTY (a page of scripts) and a
 * busy reader are the exceptions, and their texts say what to use instead.
 */
const noOtherTool = 'Do not open this address with another tool (webfetch, curl).'
/** What the agent does after a refusal: a fixed text a code, never words of the page. */
const leaveIt =
  'A fact you could not read at its source: leave it out or mark it «не проверено», and say so in client_message.'
export const readPageRefusals: Readonly<Record<ReadPageCode, string>> = {
  PAGE_NOT_FOUND: `The site has no page at this address (404). Never guess another address on this site; open a link from search results or from a page you read. ${noOtherTool} ${leaveIt}`,
  PAGE_BLOCKED: `The site refused the reader (an anti-bot check, 401, 403, 429 or 451). ${noOtherTool} Do not wait for it: find the fact on another source, or open the page in the cloud browser (web_open) when you have it.`,
  PAGE_TIMEOUT: `The site did not answer within ${readPageLimits.timeoutMs / 1000} seconds. Try once more later in the turn at most, or use another source.`,
  PAGE_TOO_LARGE: `The page is larger than ${readPageLimits.bodyBytes / 1024 / 1024} MB. Look for a shorter page of the same source (a section, a summary, an HTML version of a document).`,
  PAGE_NOT_TEXT:
    'The address is not a page of text (a PDF, an image, a file). Look for an HTML version of it, or say the client where the file is.',
  PAGE_EMPTY:
    'The page shows its text with scripts, so the reader got none. Open it in the cloud browser (web_open) when you have it, or use another source.',
  PAGE_UNREACHABLE: `The site could not be reached (no such name, a failed connection or a server error). Check the address once; do not try variants of it. ${noOtherTool} ${leaveIt}`,
  PAGE_ADDRESS_REFUSED:
    'Addresses of private networks, of this machine and of the platform are closed. Read the pages of the workspace with the platform tools.',
  PAGE_OUT_OF_RANGE:
    'The page has fewer parts than asked: read the parts its first answer names (pages).',
  PAGE_TURN_LIMIT: `This turn has read ${readPageLimits.turnReads} pages, the limit. Write the answer from what you have, and name in client_message what is left unchecked.`,
}

/** The refusals that tell a remembered address to be found by a search first (plan 103, Н1). */
type RememberedCode = 'PAGE_NOT_FOUND' | 'PAGE_UNREACHABLE'
const REMEMBERED_CODES: ReadonlySet<ReadPageCode> = new Set<RememberedCode>([
  'PAGE_NOT_FOUND',
  'PAGE_UNREACHABLE',
])

/**
 * The refusal for an address that was neither in the results of a search of this turn nor in the
 * client's request, while the turn has searches left (docs/plan/103-harness-followups.md, Н1, НР1):
 * addresses from memory were 10 of 11 refusals of a live run (plan 102, run 4), and the agent
 * tried the next remembered address instead of searching. No ban on a remembered address — the
 * advice comes after one failed; with no search left the plain refusal stands.
 */
export function rememberedRefusal(code: RememberedCode, searchesLeft: number): string {
  const search =
    `This address was neither in the results of a search of this turn nor in the client's request: ` +
    `find the page with raditi_search_web first (${searchesLeft} ${searchesLeft === 1 ? 'search' : 'searches'} left in this turn) ` +
    'and open an address from its results; do not try another address you remember.'
  return code === 'PAGE_NOT_FOUND'
    ? `The site has no page at this address (404). ${search} ${noOtherTool} ${leaveIt}`
    : `The site could not be reached (no such name, a failed connection or a server error). ${search} ${noOtherTool} ${leaveIt}`
}

/**
 * PAGE_TIMEOUT before any fetch: every slot of the process stayed busy for the whole wait. Not the
 * site's failure — the host is not counted, and the read is given back to the turn up to
 * readPageLimits.busyReturns times a turn; past them a busy read counts (plan 102, И2).
 */
export const READER_BUSY_MESSAGE = `The reader stayed busy with other pages for ${readPageLimits.timeoutMs / 1000} seconds and did not open this one. Try once more later in the turn at most, or use another source.`

/** A fetch that waited for a slot past its deadline (McpPageReaderDeps.queueWaitMs). */
class ReaderBusy extends Error {}

/** The second failure on one host says so: the agent leaves the site. */
const LEAVE_HOST = ' This site failed twice in this turn: do not open it again in this turn.'

export type ReadPageAnswer =
  ({ ok: true } & ReadPageResult) | { ok: false; code: ReadPageCode; message: string }

/** Anti-bot pages, not words an article about one carries. */
const CHALLENGE =
  /Just a moment\.\.\.|Attention Required! \| Cloudflare|cf-chl-|Checking your browser before accessing|Are you a robot\?|Подтвердите, что запросы отправляли вы/i
/**
 * Marks an ordinary page carries too — Cloudflare's script on every page it serves, the captcha of a
 * contact form: a challenge only under a refusing status or on a page without text of its own.
 */
const CHALLENGE_HINT =
  /challenge-platform|DDoS-Guard|showcaptcha|smartcaptcha|g-recaptcha|h-captcha/i
/** A challenge page is short; a long page that names one is content. */
const CHALLENGE_MAX_BYTES = 64 * 1024

const HTML_TYPES = /^(?:text\/html|application\/xhtml\+xml)\b/
const TEXT_TYPES = /^(?:text\/(?:plain|markdown|csv|x-markdown)|application\/(?:json|ld\+json))\b/
const XML_TYPES = /^(?:text\/xml|application\/(?:xml|rss\+xml|atom\+xml))\b/

interface TurnReads {
  touched: number
  reads: number
  /** Busy reads given back to the turn (readPageLimits.busyReturns at most). */
  busyReturns: number
  hosts: Map<string, number>
}

/**
 * One row of the journal of reads (`web_page_reads`): what the log line says, never the path, the
 * query or the text of a page.
 */
export interface PageReadRecord {
  workspaceId: string
  taskId: string
  turnNo: number
  host: string
  /** The HTTP status of the last answer; 0 — none came. */
  status: number
  bytes: number
  /** `ok` or a ReadPageCode. */
  code: string
  ms: number
  /** The read waited for a slot past its deadline and never left (`queue=full`). */
  busy: boolean
}

export interface McpPageReaderDeps {
  fetch: FetchPage
  now?: () => number
  log?: (line: string) => void
  /** A turn untouched this long is forgotten. */
  turnTtlMs?: number
  /** At most this many fetches of the process run at once; later ones wait up to queueWaitMs. */
  concurrency?: number
  /** How long a fetch waits for a slot before PAGE_TIMEOUT; default readPageLimits.timeoutMs. */
  queueWaitMs?: number
  /** Writes a row of the journal of reads; its failure is logged, never the agent's. */
  record?: (row: PageReadRecord) => Promise<void>
  /**
   * Where an address that was not found or not reached came from (plan 103, Н1): a remembered one
   * with searches left gets `rememberedRefusal`. Absent or null — the plain refusal.
   */
  addressOrigin?: AddressOriginOf
}

export class McpPageReader {
  readonly #logger = new Logger('McpPageReader')
  readonly #log: (line: string) => void
  readonly #now: () => number
  readonly #turns = new Map<string, TurnReads>()
  readonly #ttlMs: number
  readonly #concurrency: number
  readonly #queueWaitMs: number
  #running = 0
  readonly #waiting: (() => void)[] = []

  constructor(private readonly deps: McpPageReaderDeps) {
    this.#log = deps.log ?? ((line) => this.#logger.log(line))
    this.#now = deps.now ?? Date.now
    this.#ttlMs = deps.turnTtlMs ?? 6 * 60 * 60 * 1000
    this.#concurrency = deps.concurrency ?? 8
    this.#queueWaitMs = deps.queueWaitMs ?? readPageLimits.timeoutMs
  }

  async read(scope: McpTurnAccess, address: string, page = 1): Promise<ReadPageAnswer> {
    const turnKey = `${scope.taskId}:${scope.sessionId}:${scope.firstEpoch}:${scope.turn}`
    const turn = this.#turn(turnKey)
    const requested = URL.parse(address)
    if (requested === null) return this.#refusal('PAGE_UNREACHABLE', false)
    requested.hash = ''
    const host = requested.hostname.toLowerCase()
    if (turn.reads >= readPageLimits.turnReads) {
      this.#journal(scope, host, 0, 0, 'PAGE_TURN_LIMIT', 0)
      return this.#refusal('PAGE_TURN_LIMIT', false)
    }
    turn.reads += 1
    const article = wikipediaArticle(requested)
    const started = this.#now()
    let fetched: FetchedPage
    let fellBack = false
    try {
      fetched = await this.#limited(async () => {
        if (!article) return this.deps.fetch(requested)
        const primary = await this.deps.fetch(article.api)
        if (!WIKIPEDIA_FALLBACK_STATUSES.has(primary.status)) return primary
        // MediaWiki's REST API refused the article: the old one may still serve it.
        fellBack = true
        return this.deps.fetch(article.fallback)
      })
    } catch (error) {
      if (error instanceof ReaderBusy) {
        // Given back a few times a turn; then the busy read counts, so a loop ends at the limit.
        const returned = turn.busyReturns < readPageLimits.busyReturns
        if (returned) {
          turn.reads -= 1
          turn.busyReturns += 1
        }
        this.#journal(scope, host, 0, 0, 'PAGE_TIMEOUT', this.#now() - started, {
          busy: true,
          note: ` queue=full${returned ? '' : ' counted=1'}`,
        })
        return { ok: false, code: 'PAGE_TIMEOUT', message: READER_BUSY_MESSAGE }
      }
      const code = fetchCode(error)
      this.#journal(scope, host, 0, 0, code, this.#now() - started)
      return this.#advised(scope, requested, this.#failed(turn, host, code))
    }
    const bytes = fetched.body.length
    const note = fellBack ? { note: ' wiki=rest_v1' } : {}
    const code = this.#statusCode(fetched)
    if (code !== undefined) {
      this.#journal(scope, host, fetched.status, bytes, code, this.#now() - started, note)
      return this.#advised(scope, requested, this.#failed(turn, host, code))
    }
    const extracted = extract(fetched)
    if (extracted.code !== undefined) {
      const failure =
        extracted.code === 'PAGE_EMPTY' && challengeLike(fetched, CHALLENGE_HINT)
          ? 'PAGE_BLOCKED'
          : extracted.code
      this.#journal(scope, host, fetched.status, bytes, failure, this.#now() - started, note)
      return this.#failed(turn, host, failure)
    }
    const pages = textPages(extracted.text, readPageLimits.pageChars, readPageLimits.maxPages)
    if (page > pages.length) {
      this.#journal(
        scope,
        host,
        fetched.status,
        bytes,
        'PAGE_OUT_OF_RANGE',
        this.#now() - started,
        note,
      )
      return {
        ok: false,
        code: 'PAGE_OUT_OF_RANGE',
        message: `${readPageRefusals.PAGE_OUT_OF_RANGE} This page has ${pages.length}.`,
      }
    }
    this.#journal(scope, host, fetched.status, bytes, 'ok', this.#now() - started, note)
    const shown = article ? article.page : fetched.url
    return {
      ok: true,
      url: redactBrowserAddress(shown.href),
      title: extracted.title,
      status: fetched.status,
      page,
      pages: pages.length,
      text: pages[page - 1]!,
      source: article ? 'wikipedia' : 'page',
    }
  }

  #statusCode(fetched: FetchedPage): ReadPageCode | undefined {
    const { status } = fetched
    if (status === 404 || status === 410) return 'PAGE_NOT_FOUND'
    if ([401, 403, 429, 451].includes(status)) return 'PAGE_BLOCKED'
    // A challenge comes with 403 or 503 as often as with 200.
    if (challengeLike(fetched, CHALLENGE)) return 'PAGE_BLOCKED'
    if (status >= 400 && challengeLike(fetched, CHALLENGE_HINT)) return 'PAGE_BLOCKED'
    if (status >= 300 && status < 400) return 'PAGE_UNREACHABLE'
    if (status >= 400 || status < 200) return 'PAGE_UNREACHABLE'
    return undefined
  }

  #failed(turn: TurnReads, host: string, code: ReadPageCode): ReadPageAnswer {
    const siteFailure =
      code !== 'PAGE_ADDRESS_REFUSED' && code !== 'PAGE_TOO_LARGE' && code !== 'PAGE_NOT_TEXT'
    if (siteFailure && turn.hosts.size < 64) turn.hosts.set(host, (turn.hosts.get(host) ?? 0) + 1)
    return this.#refusal(code, (turn.hosts.get(host) ?? 0) >= 2)
  }

  /**
   * A not-found or unreachable address the turn neither found by a search nor got from the client,
   * while searches are left: the advice to search for the page replaces the plain text (Н1). The
   * second failure on a host still tells the agent to leave it.
   */
  async #advised(
    scope: McpTurnAccess,
    address: URL,
    answer: ReadPageAnswer,
  ): Promise<ReadPageAnswer> {
    if (answer.ok || !REMEMBERED_CODES.has(answer.code) || !this.deps.addressOrigin) return answer
    let origin: Awaited<ReturnType<AddressOriginOf>>
    try {
      origin = await this.deps.addressOrigin(scope, address)
    } catch {
      return answer
    }
    if (origin === null || origin.known || origin.searchesLeft <= 0) return answer
    const leave = answer.message.endsWith(LEAVE_HOST) ? LEAVE_HOST : ''
    return {
      ok: false,
      code: answer.code,
      message: `${rememberedRefusal(answer.code as RememberedCode, origin.searchesLeft)}${leave}`,
    }
  }

  #refusal(code: ReadPageCode, leave: boolean): ReadPageAnswer {
    return { ok: false, code, message: `${readPageRefusals[code]}${leave ? LEAVE_HOST : ''}` }
  }

  /**
   * One line a call and one row of `web_page_reads`: the turn's ids, the host, the status, the
   * bytes, the code and the time. The address's path and query may carry what the client is about;
   * they never reach the log or the table. The row is written best effort, not awaited.
   */
  #journal(
    scope: McpTurnAccess,
    host: string,
    status: number,
    bytes: number,
    code: string,
    ms: number,
    { note = '', busy = false }: { note?: string; busy?: boolean } = {},
  ): void {
    const shownHost = safeHost(host)
    const roundedMs = Math.max(0, Math.round(ms))
    this.#log(
      `read_page task=${scope.taskId} turn=${scope.turn} host=${shownHost} status=${status} bytes=${bytes} code=${code} ms=${roundedMs}${note}`,
    )
    const record = this.deps.record
    if (!record) return
    const row: PageReadRecord = {
      workspaceId: scope.workspaceId,
      taskId: scope.taskId,
      turnNo: scope.turn,
      host: shownHost,
      status,
      bytes,
      code,
      ms: roundedMs,
      busy,
    }
    void Promise.resolve()
      .then(() => record(row))
      .catch(() => this.#logger.warn('read_page journal row was not recorded'))
  }

  /**
   * At most `concurrency` fetches at once. A waiter is woken with the slot handed over (the count
   * stays), or leaves the queue at its deadline with ReaderBusy — never waits for ever.
   */
  async #limited<T>(work: () => Promise<T>): Promise<T> {
    if (this.#running >= this.#concurrency) await this.#slot()
    else this.#running += 1
    try {
      return await work()
    } finally {
      const next = this.#waiting.shift()
      if (next) next()
      else this.#running -= 1
    }
  }

  #slot(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const wake = () => {
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(() => {
        const index = this.#waiting.indexOf(wake)
        if (index >= 0) this.#waiting.splice(index, 1)
        reject(new ReaderBusy())
      }, this.#queueWaitMs)
      timer.unref?.()
      this.#waiting.push(wake)
    })
  }

  #turn(key: string): TurnReads {
    const now = this.#now()
    for (const [old, reads] of this.#turns) {
      if (now - reads.touched <= this.#ttlMs && this.#turns.size <= 5_000) break
      this.#turns.delete(old)
    }
    let reads = this.#turns.get(key)
    if (reads) this.#turns.delete(key)
    else reads = { touched: now, reads: 0, busyReturns: 0, hosts: new Map() }
    reads.touched = now
    // Kept in the order of use: the oldest is always first.
    this.#turns.set(key, reads)
    return reads
  }
}

/** A short body that carries a mark of an anti-bot page. */
function challengeLike(fetched: FetchedPage, marks: RegExp): boolean {
  return fetched.body.length <= CHALLENGE_MAX_BYTES && marks.test(fetched.body.toString('utf8'))
}

/** A host as a log line may carry it: lower-case letters, digits, dots, dashes, brackets, colons. */
function safeHost(host: string): string {
  return /^[a-z0-9.:[\]-]{1,253}$/.test(host) ? host : 'invalid'
}

function fetchCode(error: unknown): ReadPageCode {
  if (!(error instanceof PageFetchError)) return 'PAGE_UNREACHABLE'
  switch (error.reason) {
    case 'address_refused':
      return 'PAGE_ADDRESS_REFUSED'
    case 'timeout':
      return 'PAGE_TIMEOUT'
    case 'too_large':
      return 'PAGE_TOO_LARGE'
    default:
      return 'PAGE_UNREACHABLE'
  }
}

function extract(
  fetched: FetchedPage,
):
  | { code: ReadPageCode; title?: never; text?: never }
  | { code?: never; title: string; text: string } {
  const type = fetched.contentType.trim()
  const html = HTML_TYPES.test(type)
  const xml = XML_TYPES.test(type)
  // A server that names no type: a body that starts like HTML is read as one.
  const sniffed =
    type === '' &&
    /^\s*(?:<!doctype html|<html\b)/i.test(fetched.body.subarray(0, 512).toString('latin1'))
  if (!html && !sniffed && !xml && !TEXT_TYPES.test(type)) return { code: 'PAGE_NOT_TEXT' }
  const body = decodeBody(fetched.body, charsetOf(type, fetched.body))
  if (body.includes('\u0000')) return { code: 'PAGE_NOT_TEXT' }
  const read =
    html || sniffed ? htmlText(body, fetched.url) : { title: '', text: plainText(body, xml) }
  if (read.text.trim().length < 40) return { code: 'PAGE_EMPTY' }
  return read
}
