/* global Buffer, URL */
// The recorded web of the turn-eval stand: the search results and the pages of each request
// (infra/dev/turn-eval-verify/fixtures/*.json), served to the role mcp through intercept.mjs. A
// search phrase is matched to a recorded set by its keywords — a model words its phrases its own
// way — and a phrase that matches none gets the service's own «nothing found». A page is served by
// its address; an address that is not recorded is a 404 of that site, as a guessed address is on
// the web. Every search and every read is written down with the turn it came in, so the stand can
// tell later which addresses the agent read and which it guessed.
import { readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'

/** The words of a phrase, lower case, `ё` as `е`. */
export function wordsOf(text) {
  return String(text)
    .toLowerCase()
    .replaceAll('ё', 'е')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

/**
 * The recorded set a search phrase finds: the one with most of its keywords in the phrase (a
 * keyword is the start of a word, a stem), at least `min` of them (2 by default, 1 for a set of
 * one keyword); null — nothing found.
 */
export function matchSearch(sets, query) {
  const words = wordsOf(query)
  let best = null
  let bestScore = 0
  for (const set of sets) {
    const keywords = set.keywords.map((keyword) => wordsOf(keyword).join(' '))
    const score = keywords.filter((keyword) =>
      keyword.includes(' ')
        ? wordsOf(query).join(' ').includes(keyword)
        : words.some((word) => word.startsWith(keyword)),
    ).length
    const min = set.min ?? Math.min(2, keywords.length)
    if (score >= min && score > bestScore) {
      best = set
      bestScore = score
    }
  }
  return best
}

const xmlEscape = (text) =>
  String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

/** The answer of Yandex Search API (FORMAT_XML) for these results; none — error 15. */
export function yandexAnswer(results) {
  const body =
    results.length === 0
      ? '<response><error code="15">Sorry, there are no results for this search</error></response>'
      : `<response><results><grouping>${results
          .map(
            (result) =>
              `<group><doc><url>${xmlEscape(result.url)}</url><title>${xmlEscape(result.title)}</title>` +
              `<headline>${xmlEscape(result.headline ?? '')}</headline><passages>${(
                result.passages ?? []
              )
                .map((passage) => `<passage>${xmlEscape(passage)}</passage>`)
                .join('')}</passages></doc></group>`,
          )
          .join('')}</grouping></results></response>`
  const xml = `<?xml version="1.0" encoding="utf-8"?><yandexsearch version="1.0">${body}</yandexsearch>`
  return { rawData: Buffer.from(xml, 'utf8').toString('base64') }
}

/** An address as the stand compares addresses: no fragment, no trailing slash, host lower case. */
export function normalUrl(value) {
  try {
    const url = new URL(value)
    url.hash = ''
    const path = url.pathname.replace(/\/+$/, '')
    return `${url.protocol}//${url.host.toLowerCase().replace(/^www\./, '')}${path}${url.search}`
  } catch {
    return String(value)
  }
}

/**
 * The address of a page a request names: an article of Wikipedia by either of its REST addresses
 * (`/w/rest.php/v1/page/<Title>/html`, `/api/rest_v1/page/html/<Title>`) is the article itself.
 */
export function pageAddress(scheme, host, path) {
  const lower = host.toLowerCase()
  const wiki =
    /^\/w\/rest\.php\/v1\/page\/([^/?]+)\/html/.exec(path) ??
    /^\/api\/rest_v1\/page\/html\/([^/?]+)/.exec(path)
  if (/\.wikipedia\.org$/.test(lower) && wiki) return `https://${lower}/wiki/${wiki[1]}`
  return `${scheme}://${lower}${path}`
}

const htmlEscape = (text) =>
  String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** A recorded page as HTML: its title, paragraphs, a list of links and a menu a reader drops. */
export function pageHtml(page) {
  const paragraphs = (page.body ?? []).map((text) => `<p>${htmlEscape(text)}</p>`).join('\n')
  const links = (page.links ?? [])
    .map(([text, href]) => `<li><a href="${htmlEscape(href)}">${htmlEscape(text)}</a></li>`)
    .join('')
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${htmlEscape(page.title)}</title></head>
<body><nav><a href="/">Главная</a> <a href="/about">О нас</a></nav>
<main><article><h1>${htmlEscape(page.title)}</h1>
${paragraphs}
${links ? `<h2>Ссылки</h2><ul>${links}</ul>` : ''}
</article></main><footer>© ${htmlEscape(page.site ?? '')}</footer></body></html>`
}

/** Every fixture file of the folder: `{ id: { search, pages } }`, `common` among them. */
export async function loadFixtures(directory) {
  const fixtures = {}
  for (const name of (await readdir(directory)).filter((file) => file.endsWith('.json')).sort()) {
    const data = JSON.parse(await readFile(join(directory, name), 'utf8'))
    fixtures[name.slice(0, -'.json'.length)] = {
      search: Array.isArray(data.search) ? data.search : [],
      pages: data.pages && typeof data.pages === 'object' ? data.pages : {},
    }
  }
  return fixtures
}

/**
 * The fixture server on loopback. `setTurn(id)` names the request whose searches are tried first
 * (then `common`); every page of every fixture is served whatever the turn. `log` — what was asked,
 * in order: `{ kind: 'search', turn, query, found, results }` or `{ kind: 'page', turn, url,
 * status }`. The phrases and addresses are the stand's own synthetic data.
 */
export async function startFixtureServer({ fixtures, port = 0 }) {
  const pages = new Map()
  for (const fixture of Object.values(fixtures))
    for (const [url, page] of Object.entries(fixture.pages)) pages.set(normalUrl(url), page)
  const log = []
  let turn = null
  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'POST' && req.url === '/__search') {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        const query = String(body?.query?.queryText ?? '')
        const sets = [...(fixtures[turn]?.search ?? []), ...(fixtures.common?.search ?? [])]
        const set = matchSearch(sets, query)
        const results = set?.results ?? []
        log.push({ kind: 'search', turn, query, found: set?.id ?? null, results: results.length })
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(yandexAnswer(results)))
        return
      }
      const scheme = req.headers['x-turn-eval-scheme'] === 'http' ? 'http' : 'https'
      const host = String(req.headers.host ?? '')
      const url = pageAddress(scheme, host, req.url ?? '/')
      const page = pages.get(normalUrl(url))
      const status = page ? (page.status ?? 200) : 404
      log.push({ kind: 'page', turn, url, status })
      if (page?.redirect) {
        res.writeHead(301, { location: page.redirect })
        res.end()
        return
      }
      if (!page || status !== 200) {
        res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' })
        res.end(
          status === 404
            ? '<!doctype html><title>404</title><h1>Страница не найдена</h1>'
            : '<!doctype html><title>Доступ ограничен</title><h1>Доступ ограничен</h1>',
        )
        return
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(pageHtml(page))
    } catch {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' })
      res.end('fixture server error')
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  return {
    port: server.address().port,
    log,
    /** The entries of the log since `mark` (a length of the log). */
    since: (mark) => log.slice(mark),
    setTurn(id) {
      turn = id
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
