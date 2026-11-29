import type { BrowserToolResult } from '@repo/domain'

/**
 * Pages that are no content of a site (docs/plan/101-harness-reliability.md, С8): an anti-bot
 * check or a CAPTCHA in front of a page, and a search engine's «sorry», consent or empty result
 * page. The worker answers them as any page — web_open said ok on Google's «sorry» and on an empty
 * Bing — and the agent then reads them as data. `apps/mcp` recognises them in the answer and
 * refuses it with a fixed code instead, so the agent leaves the page rather than retries it.
 *
 * Only marks of a page that is nothing but the check count: a title or an address the check pages
 * carry, or words of the check in a short tree. A form of the client's site with a reCAPTCHA box
 * at its end stays a page the agent works on, and so does a page about CAPTCHAs.
 */
export const pageBlockCodes = ['PAGE_BLOCKED', 'SEARCH_ENGINE'] as const
export type PageBlockCode = (typeof pageBlockCodes)[number]

/** A tree of a check page is short; a longer one is content that may mention a check. */
const CHECK_TREE_MAX = 3000
/** A result page with fewer links than this and no more text found nothing. */
const RESULT_LINKS_MIN = 5
const RESULT_TREE_MIN = 600

/** Titles of check pages: Cloudflare, DDoS-Guard, Yandex SmartCaptcha, generic ones. */
const CHECK_TITLE =
  /^(?:Just a moment\.{3}|Один момент\.{3}|Attention Required! \| Cloudflare|DDoS-Guard|Captcha|Вы не робот\??|Are you a robot\??|Checking your browser.*|Security check|Access denied \| .+ used Cloudflare.*)$/i
/** Addresses of check pages, whatever the site. */
const CHECK_PATH = /\/(?:showcaptcha|cdn-cgi\/challenge-platform|checkcaptcha)(?:[/?]|$)/i
/** Words only a check page says, read in a short tree. */
const CHECK_TEXT =
  /Verify you are human|Checking your browser|Checking if the site connection is secure|needs to review the security of your connection|Подтвердите, что запросы отправляли вы|unusual traffic from your computer network|Our systems have detected unusual traffic|Are you a robot\?|bots use DuckDuckGo too|Please complete the following challenge|DDoS-Guard/i
/** A search engine that found nothing. */
const NO_RESULTS =
  /There are no results for|did not match any documents|No results found for|ничего не нашлось|ничего не найдено|По вашему запросу ничего не/i

/** The web search engines; a search engine's other services (maps, mail) are sites. */
const ENGINES: readonly Readonly<{ host: RegExp; results: RegExp }>[] = [
  { host: /(?:^|\.)google\.[a-z]{2,3}(?:\.[a-z]{2})?$/, results: /^\/(?:search|webhp)?$/ },
  {
    host: /(?:^|\.)yandex\.(?:ru|com|by|kz|uz|com\.tr)$|^ya\.ru$/,
    results: /^\/(?:yand)?search\/?$/,
  },
  { host: /(?:^|\.)bing\.com$/, results: /^\/search$/ },
  { host: /(?:^|\.)duckduckgo\.com$/, results: /^\/(?:html|lite)?\/?$/ },
  { host: /^search\.yahoo\.com$/, results: /^\/search/ },
  { host: /^search\.brave\.com$/, results: /^\/search$/ },
  { host: /(?:^|\.)baidu\.com$/, results: /^\/s$/ },
  { host: /^go\.mail\.ru$/, results: /^\/search$/ },
  { host: /^nova\.rambler\.ru$/, results: /^\/search$/ },
  { host: /(?:^|\.)ecosia\.org$/, results: /^\/search$/ },
  { host: /(?:^|\.)startpage\.com$/, results: /^\/(?:do\/)?search$/ },
  { host: /(?:^|\.)qwant\.com$/, results: /^\/$/ },
]
/** A search engine's «sorry» and consent pages. */
const ENGINE_WALL_HOST = /^consent\.(?:google|youtube|yahoo)\.|^(?:guce|consent)\.yahoo\.com$/
const ENGINE_WALL_PATH = /^\/(?:sorry|showcaptcha|checkcaptcha)(?:\/|$)/

/** The host of an address, lower case, without a final dot and `www.`; never its path. */
export function pageHostOf(url: string): string | undefined {
  try {
    const { hostname } = new URL(url)
    const host = hostname
      .toLowerCase()
      .replace(/\.$/, '')
      .replace(/^www\./, '')
    return host === '' ? undefined : host
  } catch {
    return undefined
  }
}

/** What a page is, when it is no content: the address and the title, and the tree when read. */
export function pageBlockOf(
  page: Readonly<{ url: string; title: string }>,
  tree?: Readonly<{ text: string; truncated: boolean }>,
): PageBlockCode | undefined {
  let url: URL
  try {
    url = new URL(page.url)
  } catch {
    return undefined
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  const title = page.title.trim()
  const shortTree = tree !== undefined && !tree.truncated && tree.text.length <= CHECK_TREE_MAX
  const check =
    CHECK_TITLE.test(title) ||
    CHECK_PATH.test(url.pathname) ||
    (shortTree && CHECK_TEXT.test(tree.text))
  if (ENGINE_WALL_HOST.test(host)) return 'SEARCH_ENGINE'
  const engine = ENGINES.find((one) => one.host.test(host))
  if (engine === undefined) return check ? 'PAGE_BLOCKED' : undefined
  if (check || ENGINE_WALL_PATH.test(url.pathname)) return 'SEARCH_ENGINE'
  if (tree !== undefined && engine.results.test(url.pathname) && hasQuery(url))
    return emptyResults(tree) ? 'SEARCH_ENGINE' : undefined
  return undefined
}

/** The words searched for, under any name an engine gives them. */
const QUERY_PARAMS = ['q', 'text', 'p', 'wd', 'query'] as const
const hasQuery = (url: URL) =>
  QUERY_PARAMS.some((name) => (url.searchParams.get(name) ?? '') !== '')

/** A result page that found nothing: it says so, or it is short and has next to no links. */
function emptyResults(tree: Readonly<{ text: string; truncated: boolean }>): boolean {
  if (tree.truncated) return false
  if (tree.text.length <= CHECK_TREE_MAX && NO_RESULTS.test(tree.text)) return true
  const links = tree.text.split('\n').filter((line) => /^\s*- link\b/.test(line)).length
  return links < RESULT_LINKS_MIN && tree.text.length < RESULT_TREE_MIN
}

/**
 * The page an answer of `web_open` or `web_observe` shows, as `pageBlockOf` reads it; the tree
 * only of a whole page (not of one element) and only when the answer has one.
 */
export function blockOfResult(
  result: BrowserToolResult,
  wholePage: boolean,
): PageBlockCode | undefined {
  if (result.tool !== 'web_open' && result.tool !== 'web_observe') return undefined
  const tree =
    wholePage && typeof result.tree === 'string'
      ? { text: result.tree, truncated: result.truncated === true }
      : undefined
  return pageBlockOf(result.page, tree)
}
