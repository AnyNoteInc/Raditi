import { redactLinkAddress, readPageLimits } from '@repo/domain'

/**
 * The main text of a page for `raditi_read_page` (docs/plan/101-harness-reliability.md, К1): no
 * markup, scripts, styles, menus or footers — headings, paragraphs, lists, table rows and links as
 * `[text](address)`. Without a parser of its own: a page is untrusted input and the reader only
 * cuts text out of it, so a broken page gives worse text, never an error.
 */

/** Elements whose whole content is never text of the page. */
const DROPPED = [
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'math',
  'iframe',
  'object',
  'canvas',
  'select',
  'button',
  'textarea',
]
/** Elements of raw text: one left open runs to the end of the page. */
const RAW_TEXT: ReadonlySet<string> = new Set(['script', 'style', 'noscript', 'template'])
/** Parts of a page around its content: dropped inside the main part too. */
const CHROME = ['nav', 'aside', 'footer', 'form', 'dialog']

const BLOCK =
  /^(?:p|div|section|article|main|header|ul|ol|dl|dd|dt|table|thead|tbody|tfoot|tr|blockquote|pre|figure|figcaption|address|hr|details|summary|center)$/

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  laquo: '«',
  raquo: '»',
  bdquo: '„',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  deg: '°',
  times: '×',
  minus: '−',
  middot: '·',
  bull: '•',
  euro: '€',
  thinsp: ' ',
  ensp: ' ',
  emsp: ' ',
  shy: '',
  zwnj: '',
  zwj: '',
  sect: '§',
  para: '¶',
  plusmn: '±',
  frac12: '½',
  num: '#',
}

/** Text with its character references undone; an unknown one stays as written. */
export function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,31});?/gi,
    (whole, name: string) => {
      if (name.startsWith('#')) {
        const code =
          name[1] === 'x' || name[1] === 'X'
            ? Number.parseInt(name.slice(2), 16)
            : Number(name.slice(1))
        if (
          !Number.isInteger(code) ||
          code <= 0 ||
          code > 0x10ffff ||
          (code >= 0xd800 && code <= 0xdfff)
        )
          return ''
        return String.fromCodePoint(code)
      }
      return NAMED_ENTITIES[name.toLowerCase()] ?? whole
    },
  )
}

/**
 * The pages are untrusted and up to 4 MB: a pattern like `<x\b[^>]*>[\s\S]*?</x>` retried at every
 * unclosed `<x>` is quadratic, and a page of them would hold the role's event loop for minutes. The
 * elements are therefore found by `indexOf`, each character looked at a bounded number of times.
 */

/** Lower case of ASCII letters only, so that indexes stay those of the source. */
function asciiLower(text: string): string {
  return text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase())
}

function isWordChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 97 && code <= 122) ||
    (code >= 65 && code <= 90) ||
    code === 95
  )
}

/** The next `<name` followed by no word character (`\b`), at or after `from`; -1 — none. */
function nextNamed(lower: string, name: string, from: number): number {
  const needle = `<${name}`
  for (let at = from; ;) {
    const start = lower.indexOf(needle, at)
    if (start < 0 || !isWordChar(lower.charCodeAt(start + needle.length))) return start
    at = start + 1
  }
}

/** The next open tag `<name …>` at or after `from`. */
function nextOpenTag(
  lower: string,
  name: string,
  from: number,
): { start: number; end: number } | undefined {
  const start = nextNamed(lower, name, from)
  if (start < 0) return undefined
  const close = lower.indexOf('>', start)
  return close < 0 ? undefined : { start, end: close + 1 }
}

const CLOSE_REST = /\s*>/y

/** The next end tag `</name\s*>` at or after `from`. */
function nextCloseTag(
  lower: string,
  name: string,
  from: number,
): { start: number; end: number } | undefined {
  const needle = `</${name}`
  for (let at = from; ;) {
    const start = lower.indexOf(needle, at)
    if (start < 0) return undefined
    CLOSE_REST.lastIndex = start + needle.length
    if (CLOSE_REST.test(lower)) return { start, end: CLOSE_REST.lastIndex }
    at = start + 1
  }
}

/**
 * Every `<name …>…</name>`, leftmost first and each to its first end tag (what a lazy pattern
 * matches), replaced by what `replace` makes of its open tag and its content.
 */
function replaceElements(
  html: string,
  name: string,
  replace: (open: string, inner: string) => string,
): string {
  const lower = asciiLower(html)
  let out = ''
  let done = 0
  for (;;) {
    const open = nextOpenTag(lower, name, done)
    if (!open) break
    const close = nextCloseTag(lower, name, open.end)
    // No end tag after this open one: none after a later one either.
    if (!close) break
    out +=
      html.slice(done, open.start) +
      replace(html.slice(open.start, open.end), html.slice(open.end, close.start))
    done = close.end
  }
  return done === 0 ? html : out + html.slice(done)
}

/** The content of the first `<name …>…</name>`; undefined — none. */
function firstElementContent(html: string, name: string): string | undefined {
  const lower = asciiLower(html)
  const open = nextOpenTag(lower, name, 0)
  const close = open && nextCloseTag(lower, name, open.end)
  return open && close ? html.slice(open.end, close.start) : undefined
}

/** The text without a tag the end cut short: after it every `<…` has its `>`. */
function withoutCutTag(text: string): string {
  const cut = text.indexOf('<', text.lastIndexOf('>') + 1)
  return cut < 0 ? text : text.slice(0, cut)
}

/** The tags taken out (linear: every `<` left has a `>` after it). */
function stripTags(text: string, by: string): string {
  return withoutCutTag(text).replace(/<[^>]*>/g, by)
}

/** The content of every `<name …>…</name>` removed, nested ones too. */
function dropElements(html: string, names: readonly string[]): string {
  let text = html
  for (const name of names) {
    // Nested elements of one name: the innermost goes first, so a few passes take them all.
    for (let pass = 0; pass < 4; pass++) {
      const next = replaceElements(text, name, () => ' ')
      if (next === text) break
      text = next
    }
    // An element of raw text left open runs to the end of the page.
    if (RAW_TEXT.has(name)) {
      const open = nextOpenTag(asciiLower(text), name, 0)
      if (open) text = `${text.slice(0, open.start)} `
    }
  }
  return text
}

/**
 * The main part of a page: from the first `<main>` to its last `</main>`, or else from the first
 * `<article>` to the last `</article>`, when it holds enough text; else the body.
 */
function mainPart(html: string): { html: string; main: boolean } {
  for (const name of ['main', 'article']) {
    const lower = asciiLower(html)
    const open = nextOpenTag(lower, name, 0)
    const close = lower.lastIndexOf(`</${name}`)
    if (open && close > open.start) {
      const part = html.slice(open.end, close)
      if (stripTags(part, '').trim().length >= 200) return { html: part, main: true }
    }
  }
  const body = nextOpenTag(asciiLower(html), 'body', 0)
  return { html: body ? html.slice(body.end) : html, main: false }
}

/** The value of an attribute of a tag, as written. */
function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined
}

/** An absolute http(s) address of a link, its secrets hidden; undefined — no link to give. */
function linkAddress(href: string | undefined, base: URL): string | undefined {
  if (href === undefined) return undefined
  const value = decodeEntities(href).trim()
  if (value === '' || value.startsWith('#')) return undefined
  const url = URL.parse(value, base)
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:')) return undefined
  if (url.username !== '' || url.password !== '') return undefined
  const address = redactLinkAddress(url.href)
  return address.length <= 300 ? address : undefined
}

/** The title of a page: its `<title>`, else its first `<h1>`. */
export function pageTitle(html: string): string {
  const title = firstElementContent(html, 'title')
  const raw = title?.trim() ? title : (firstElementContent(html, 'h1') ?? '')
  return decodeEntities(stripTags(raw, ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, readPageLimits.titleChars)
}

/** Lines of text: spaces collapsed, at most one empty line between paragraphs. */
export function tidyText(text: string): string {
  // Every space but the line break, as `\s` knows it (\u2028, \ufeff, \u1680 too): a long run of
  // one left in a line made a pattern with `\s*…$` quadratic on a page of it.
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/(?:[^\S\n]|\u200b)+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** The head taken out: it ends at `</head>` or, where that is left out, at `<body>`. */
function withoutHead(html: string): string {
  const lower = asciiLower(html)
  const open = nextOpenTag(lower, 'head', 0)
  if (!open) return html
  const close = nextCloseTag(lower, 'head', open.end)
  const body = nextNamed(lower, 'body', open.end)
  const end = close && (body < 0 || close.start < body) ? close.end : body >= 0 ? body : undefined
  return end === undefined ? html : `${html.slice(0, open.start)} ${html.slice(end)}`
}

/** The main text of an HTML page; `base` resolves its relative links. */
export function htmlText(html: string, base: URL): { title: string; text: string } {
  const title = pageTitle(html)
  let source = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/g, ' ')
  source = dropElements(withoutCutTag(source), DROPPED)
  source = withoutHead(source)
  const part = mainPart(source)
  // Outside the main part the header is the site's, not the article's.
  let body = dropElements(part.html, part.main ? CHROME : [...CHROME, 'header'])
  body = replaceElements(withoutCutTag(body), 'a', (open, inner) => {
    const label = stripTags(inner, ' ').replace(/\s+/g, ' ').trim()
    const address = linkAddress(attribute(` ${open.slice(2, -1)}`, 'href'), base)
    if (label === '') return ''
    // A link's label is markup-free; its brackets would break the `[text](address)` form.
    return address === undefined ? label : `[${label.replace(/[[\]]/g, '')}](${address})`
  })
  body = body.replace(
    /<(\/?)([a-z][a-z0-9]*)\b[^>]*>/gi,
    (_tag, closing: string, rawName: string) => {
      const name = rawName.toLowerCase()
      const heading = /^h([1-6])$/.exec(name)
      if (heading) return closing ? '\n\n' : `\n\n${'#'.repeat(Number(heading[1]))} `
      if (name === 'br') return '\n'
      if (name === 'li') return closing ? '' : '\n- '
      if (name === 'td' || name === 'th') return closing ? ' | ' : ' '
      if (name === 'p' || name === 'blockquote' || name === 'pre' || name === 'table') return '\n\n'
      if (BLOCK.test(name)) return '\n'
      return ''
    },
  )
  const text = tidyText(decodeEntities(body))
    .split('\n')
    // Without `\s*\|$`: retried at every space of a long run it is quadratic.
    .map((line) => line.replace(/^\|/, '').replace(/\|$/, '').trim())
    .join('\n')
  return { title, text: tidyText(text) }
}

/** The text of a page served as text: plain text as it is, the tags of XML taken out. */
export function plainText(body: string, xml: boolean): string {
  return tidyText(xml ? decodeEntities(stripTags(body, ' ')) : body)
}

/**
 * The text cut into pages of at most `size` characters, each ending at a paragraph, a line or a
 * word when one is near; at most `max` pages.
 */
export function textPages(text: string, size: number, max: number): string[] {
  const pages: string[] = []
  let rest = text
  while (rest.length > 0 && pages.length < max) {
    if (rest.length <= size) {
      pages.push(rest)
      break
    }
    const head = rest.slice(0, size)
    const floor = Math.floor(size * 0.6)
    let cut = head.lastIndexOf('\n\n')
    if (cut < floor) cut = head.lastIndexOf('\n')
    if (cut < floor) cut = head.lastIndexOf(' ')
    if (cut < floor) cut = size
    pages.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  return pages.length > 0 ? pages : ['']
}

/** The charset a page names: its Content-Type, else a `<meta>` of its head. */
export function charsetOf(contentType: string, head: Buffer): string {
  const fromHeader = /charset\s*=\s*"?([\w.:-]+)/i.exec(contentType)?.[1]
  if (fromHeader) return fromHeader.toLowerCase()
  const ascii = head.subarray(0, 4096).toString('latin1')
  const fromMeta = /<meta\b[^>]*charset\s*=\s*["']?([\w.:-]+)/i.exec(ascii)?.[1]
  return (fromMeta ?? 'utf-8').toLowerCase()
}

/** Bytes as text in their charset; utf-8 when the charset is unknown. */
export function decodeBody(body: Buffer, charset: string): string {
  try {
    return new TextDecoder(charset).decode(body)
  } catch {
    return new TextDecoder('utf-8').decode(body)
  }
}
