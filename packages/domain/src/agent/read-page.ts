import { z } from 'zod'

/**
 * The platform's page reader (`raditi_read_page`, docs/plan/101-harness-reliability.md, К1, ОН18):
 * the main text of one public page, in pages of about 12 000 characters. A separate tool the agent
 * calls by itself — never chained to the web search (ВЯ5: no search engine of our own). The mcp
 * role fetches it with its address checks (no private network, no platform address); the fetch
 * tool of the CLI stays as the fallback.
 */
export const readPageLimits = {
  /** Characters of the text one answer carries at most. */
  pageChars: 12_000,
  /** The pages of one document the reader serves; the rest is cut. */
  maxPages: 40,
  /** The longest address the tool takes. */
  urlChars: 2048,
  /** Bytes of a body, after decompression; more — PAGE_TOO_LARGE. */
  bodyBytes: 4 * 1024 * 1024,
  /** The whole fetch, redirects included. */
  timeoutMs: 15_000,
  /** Redirects one fetch follows. */
  redirects: 5,
  /** Reads one turn may make; then PAGE_TURN_LIMIT. */
  turnReads: 40,
  /**
   * Reads refused as «the reader is busy» (no slot within timeoutMs) that a turn gets back; past
   * them a busy read counts toward turnReads, so a looping agent cannot retry for ever (plan 102, И2).
   */
  busyReturns: 3,
  /** The longest title kept. */
  titleChars: 300,
} as const

/**
 * The stable codes of a refused read (the platform codes of С1, `^[A-Z][A-Z0-9_]{2,39}$`); each
 * comes with a fixed text of what to do next.
 */
export const readPageCodes = [
  'PAGE_NOT_FOUND',
  'PAGE_BLOCKED',
  'PAGE_TIMEOUT',
  'PAGE_TOO_LARGE',
  'PAGE_NOT_TEXT',
  'PAGE_EMPTY',
  'PAGE_UNREACHABLE',
  'PAGE_ADDRESS_REFUSED',
  'PAGE_OUT_OF_RANGE',
  'PAGE_TURN_LIMIT',
] as const
export type ReadPageCode = (typeof readPageCodes)[number]

/** An address the reader takes: http or https, no user or password, within its length. */
export const readPageUrlSchema = z
  .string()
  .trim()
  .min(8)
  .max(readPageLimits.urlChars)
  .refine((value) => {
    const url = URL.parse(value)
    return (
      url !== null &&
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.username === '' &&
      url.password === '' &&
      url.hostname !== ''
    )
  }, 'an http or https address without a user or a password')

/** What a successful read answers. */
export const readPageResultSchema = z.strictObject({
  /** The address the text came from, after redirects, with its secret parameters hidden. */
  url: z.string().max(readPageLimits.urlChars * 2),
  title: z.string().max(readPageLimits.titleChars),
  /** The HTTP status of the last answer. */
  status: z.number().int().min(100).max(599),
  page: z.number().int().min(1).max(readPageLimits.maxPages),
  pages: z.number().int().min(1).max(readPageLimits.maxPages),
  text: z.string().max(readPageLimits.pageChars + 200),
  /** `wikipedia` — the article came from the REST API of Wikipedia (MediaWiki REST, `rest_v1` as the fallback), not its page. */
  source: z.enum(['page', 'wikipedia']),
})
export type ReadPageResult = z.infer<typeof readPageResultSchema>
