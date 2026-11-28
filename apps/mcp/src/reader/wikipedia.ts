/**
 * An article of Wikipedia is read through its REST API (docs/plan/101-harness-reliability.md, К1;
 * docs/plan/102-harness-eval.md, И2): the pages of `*.wikipedia.org` answer automated clients with
 * 429 (the turn of 28.11.2026), the API serves the same article, without the site's menus, to a
 * client that names itself. Wikimedia moves its clients off `/api/rest_v1` to the REST API of
 * MediaWiki (`/w/rest.php/v1/page/<Title>/html`): that one is asked first, `rest_v1` only when it
 * answers 403, 404 or 410.
 */

const WIKIPEDIA_HOST = /^([a-z][a-z0-9-]{1,15})(?:\.m)?\.wikipedia\.org$/
/** Pages that are no article: the API has no HTML of them. */
const NOT_ARTICLE = /^(?:Special|Служебная|Special_|Файл|File|Обсуждение|Talk):/i

/** The answers of the MediaWiki REST API after which `rest_v1` is asked. */
export const WIKIPEDIA_FALLBACK_STATUSES: ReadonlySet<number> = new Set([403, 404, 410])

export interface WikipediaArticle {
  /** The address the HTML of the article is fetched from: the REST API of MediaWiki. */
  api: URL
  /** The old REST address (`rest_v1`), asked when `api` answers 403, 404 or 410. */
  fallback: URL
  /** The address of the article as a reader opens it. */
  page: URL
}

/** The REST addresses of an article's HTML; undefined — not an article of Wikipedia. */
export function wikipediaArticle(url: URL): WikipediaArticle | undefined {
  const host = WIKIPEDIA_HOST.exec(url.hostname.toLowerCase())
  if (!host || !url.pathname.startsWith('/wiki/')) return undefined
  // An address with `action=` or `oldid=` asks for something other than the article.
  if (url.searchParams.has('action') || url.searchParams.has('oldid')) return undefined
  const encoded = url.pathname.slice('/wiki/'.length)
  let title: string
  try {
    title = decodeURIComponent(encoded)
  } catch {
    return undefined
  }
  if (title === '' || NOT_ARTICLE.test(title)) return undefined
  const lang = host[1]!
  const name = encodeURIComponent(title.replaceAll(' ', '_'))
  const origin = `https://${lang}.wikipedia.org`
  return {
    api: new URL(`${origin}/w/rest.php/v1/page/${name}/html`),
    fallback: new URL(`${origin}/api/rest_v1/page/html/${name}`),
    page: new URL(`${origin}/wiki/${name}`),
  }
}
