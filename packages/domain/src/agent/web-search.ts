import { z } from 'zod'

/**
 * The access of the agent's web search (`raditi_search_web`, Yandex Search API; spec §20,
 * «Веб-поиск агента — Yandex Search API, 11.11.2026»): kept in Vault where the keys of the model
 * are, `subs/` (one version, CAS). The operator command of the llm app writes it and never reads
 * it back; the mcp role reads it and nothing else of `subs/` (policy `mcp-content`); the gateway
 * is denied it.
 */
export const WEB_SEARCH_KEY_PATH = 'subs/search/yandex'
/** The API key of the service account with the role `search-api.webSearch.user`. */
export const WEB_SEARCH_KEY_FIELD = 'key'
/** The folder of Yandex Cloud the searches are billed to; not a secret, kept beside the key. */
export const WEB_SEARCH_FOLDER_FIELD = 'folderId'
/** What a key of the search service looks like: its problems are said, never the value. */
export const webSearchKeySchema = z
  .string()
  .regex(/^[\x21-\x7e]{16,512}$/, 'must be 16 to 512 visible ASCII characters')
/** A folder id of Yandex Cloud (`b1g…`): lower-case letters and digits. */
export const webSearchFolderSchema = z
  .string()
  .regex(/^[a-z0-9]{8,64}$/, 'must be 8 to 64 lower-case letters and digits')

/** The access the search is made with: the API key and the folder it is billed to. */
export interface WebSearchCredentials {
  apiKey: string
  folderId: string
}

/** The most result addresses one search call keeps as hashes (`web_search_calls`, CHECK). */
export const WEB_SEARCH_RESULT_HASHES_MAX = 50

/**
 * The form of an address both sides hash (docs/plan/102-harness-eval.md, finding B; spec ВП4 as
 * changed by default in plan 102): mcp stores the sha256 (hex) of this form for each result of a
 * search, core hashes the links of an answer the same way to tell «known from the results» from
 * unopened. The host in lower case without `www.` and the final dot, the path without its final
 * slashes, the query as it is; no scheme, no user, no fragment. Null — not an http(s) address.
 * Hashing stays with the callers (node:crypto): this package runs in the browser too.
 */
export function webSearchResultKey(address: string): string | null {
  const url = URL.parse(address.trim())
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null
  const host = url.hostname
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^www\./, '')
  if (host === '') return null
  const path = url.pathname.replace(/\/+$/, '')
  return `${host}${url.port ? `:${url.port}` : ''}${path}${url.search}`
}
