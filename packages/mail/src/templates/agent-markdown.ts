import { esc } from './layout.ts'

// The body of a letter the agent composed (docs/plan/107-agent-mail.md, Пч7): plain text or a tiny
// subset of Markdown. Every character of HTML is escaped first; only then do a few patterns of the
// escaped text become markup the renderer writes itself — headings `#`..`###`, lists `-`, `*`,
// `1.`, paragraphs, `**bold**`, links `[text](https://…)` and bare `http(s)://` addresses without
// credentials. Nothing else the agent wrote ever becomes markup.

const H_STYLE = 'margin:0 0 12px;font-size:18px;line-height:1.3'
const LIST_STYLE = 'margin:0 0 16px;padding-left:24px'
const LINK_STYLE = 'color:#1f5eff'

// After escaping, `&` stands only at the start of an entity: an address runs until whitespace or
// an entity other than `&amp;` — `&quot;`, `&lt;`, `&#39;` end it, so nothing breaks out of href.
const URL_CHARS = String.raw`https?:\/\/[^\s&<>"'()\[\]]*(?:&amp;[^\s&<>"'()\[\]]*)*`
const INLINE = new RegExp(
  String.raw`\[([^\]\n]{1,500})\]\((${URL_CHARS})\)|(${URL_CHARS})|\*\*([^*\n]{1,2000}?)\*\*`,
  'gu',
)
const TRAILING = /[.,;:!?]+$/u

/** The address an escaped match names, or null when it is not a plain http(s) one. */
function safeHref(escaped: string): string | null {
  let url: URL
  try {
    url = new URL(escaped.replaceAll('&amp;', '&'))
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.username !== '' || url.password !== '') return null
  return url.href
}

const link = (href: string, label: string): string =>
  `<a href="${esc(href)}" style="${LINK_STYLE}">${label}</a>`

/** The inline markup of one line of escaped text. */
function inline(escaped: string): string {
  return escaped.replace(
    INLINE,
    (whole, label?: string, target?: string, bare?: string, bold?: string) => {
      if (label !== undefined && target !== undefined) {
        const href = safeHref(target)
        return href ? link(href, label) : whole
      }
      if (bare !== undefined) {
        const tail = TRAILING.exec(bare)?.[0] ?? ''
        const address = bare.slice(0, bare.length - tail.length)
        const href = safeHref(address)
        return href ? `${link(href, address)}${tail}` : whole
      }
      if (bold !== undefined) return `<strong>${bold}</strong>`
      return whole
    },
  )
}

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'ul' | 'ol'; items: string[] }
  | { kind: 'p'; lines: string[] }

const HEADING = /^(#{1,3})[ \t]+(.+?)[ \t#]*$/u
const BULLET = /^[ \t]*[-*][ \t]+(.+)$/u
const NUMBERED = /^[ \t]*\d{1,9}[.)][ \t]+(.+)$/u

function blocksOf(escaped: string): Block[] {
  const blocks: Block[] = []
  for (const raw of escaped.split('\n')) {
    const line = raw.trimEnd()
    const last = blocks.at(-1)
    if (line.trim() === '') {
      if (last?.kind === 'p' && last.lines.length > 0) blocks.push({ kind: 'p', lines: [] })
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1]!.length, text: heading[2]! })
      continue
    }
    const bullet = BULLET.exec(line)
    const numbered = bullet ? null : NUMBERED.exec(line)
    const item = bullet ?? numbered
    if (item) {
      const kind = bullet ? 'ul' : 'ol'
      if (last?.kind === kind) last.items.push(item[1]!)
      else blocks.push({ kind, items: [item[1]!] })
      continue
    }
    if (last?.kind === 'p') last.lines.push(line.trim())
    else blocks.push({ kind: 'p', lines: [line.trim()] })
  }
  return blocks.filter((block) => block.kind !== 'p' || block.lines.length > 0)
}

/** The HTML of the agent's body: escaped first, then the safe subset of Markdown. */
export function agentBodyHtml(body: string): string {
  return blocksOf(esc(body.replace(/\r\n?/gu, '\n')))
    .map((block) => {
      if (block.kind === 'heading')
        return `<h${block.level} style="${H_STYLE}">${inline(block.text)}</h${block.level}>`
      if (block.kind === 'p')
        return `<p style="margin:0 0 16px">${block.lines.map(inline).join('<br>')}</p>`
      const items = block.items.map((item) => `<li>${inline(item)}</li>`).join('')
      return `<${block.kind} style="${LIST_STYLE}">${items}</${block.kind}>`
    })
    .join('')
}
