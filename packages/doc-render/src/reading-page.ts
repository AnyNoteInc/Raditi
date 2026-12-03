import { createElement, type ReactElement } from 'react'
import { diagramLimits, type DiagramEngine } from '@repo/domain/artifacts'
import { pageLimits } from '@repo/domain/pages/limits'

import { documentMarkdownElement, type DiagramRender } from './document-markdown.ts'

// The page for reading (docs/plan/69-pages.md, Ст11): a text document drawn once into HTML by the
// very tree and rules of the cabinet's tab, dressed in Raditi's own style, nothing loaded from
// anywhere. It is served under PAGE_READING_CSP — no script at all — so it carries none. The server
// renderer is imported when a page is drawn: Next refuses a static import of react-dom/server in
// its server graph, which reaches this package through @repo/trpc. Nothing it renders calls a hook:
// there `react` is the react-server copy and react-dom/server sets the dispatcher of its own
// (docs/plan/113-document-diagrams.md, СД7).

/**
 * The style of a page for reading: the paper and ink of the cabinet (`@repo/ui` tokens), the fonts
 * of the system, a column for reading, light and dark.
 */
export const READING_PAGE_CSS = `
:root{color-scheme:light dark;--paper:#FFF8EC;--card:#FFFCF5;--ink:#241710;--muted:#695547;--rule:#E1CDB6;--accent:#A63D12;--code:#F3E7D5}
@media (prefers-color-scheme:dark){:root{--paper:#241710;--card:#352217;--ink:#FFF1DE;--muted:#C6AE95;--rule:#5A3C28;--accent:#FFB86B;--code:#352217}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--paper);color:var(--ink);font:17px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;overflow-wrap:anywhere}
main{max-width:46rem;margin:0 auto;padding:3rem 1rem 4rem}
h1,h2,h3,h4,h5,h6{line-height:1.25;margin:2em 0 .6em;font-weight:650}
h1{font-size:2rem;margin-top:0}
h2{font-size:1.45rem;padding-bottom:.3em;border-bottom:1px solid var(--rule)}
h3{font-size:1.2rem}
p,ul,ol,blockquote,pre,table{margin:0 0 1em}
a{color:var(--accent);text-underline-offset:.15em}
[data-host]{color:var(--muted);font-size:.9em}
[data-missing-document],[data-image-missing]{color:var(--muted);font-style:italic}
img{max-width:100%;height:auto;border-radius:8px}
blockquote{margin-left:0;padding:.2em 1em;border-left:3px solid var(--rule);color:var(--muted)}
code{font:.9em/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--code);padding:.1em .3em;border-radius:4px}
pre{background:var(--code);padding:1em;border-radius:8px;overflow-x:auto}
pre code{background:none;padding:0}
table{border-collapse:collapse;display:block;max-width:100%;overflow-x:auto}
th,td{border:1px solid var(--rule);padding:.4em .7em;text-align:left;vertical-align:top}
th{background:var(--card)}
hr{border:0;border-top:1px solid var(--rule);margin:2em 0}
li>input[type=checkbox]{margin-right:.4em}
figure[data-diagram]{margin:0 0 1em}
figure[data-diagram]>img{display:block;max-width:100%;height:auto;background:#fff;padding:12px;border-radius:8px;border:1px solid var(--rule)}
figure[data-diagram]>details{margin-top:.4em}
figure[data-diagram]>details>summary{color:var(--muted);font-size:.9em;cursor:pointer}
figure[data-diagram]>details>pre{margin:.5em 0 0}
`
  .trim()
  .replace(/\n/g, '')

/** The words of a picture of a diagram on a page for reading (rule 10). */
export const DIAGRAM_PICTURE_ALT = 'Схема'
export const DIAGRAM_TEXT_SUMMARY = 'Текст схемы'

/** A kept picture of a diagram: the clean SVG the render pool drew, and its size. */
export interface ReadingPageDiagram {
  svg: string
  width: number
  height: number
}

export interface ReadingPageInput {
  /** The title of the page: its `<title>`, as the client named the document. */
  title: string
  /** The Markdown of the document, its own `# …` heading included (`assembleDocMarkdown`). */
  markdown: string
  /**
   * The page is shown in a frame `srcdoc` of the cabinet, not published: its address is the
   * cabinet's, so a link to a heading is `about:srcdoc#doc-…`, and links from the root of a site
   * are words — the document has no site there, and they would take the frame to the cabinet.
   */
  framed?: boolean
  /**
   * The kept picture of a block of a diagram, by its engine and its text
   * (docs/plan/113-document-diagrams.md, СД7); null — not drawn: the block stays code. None — every
   * block of a diagram is code.
   */
  diagrams?: (diagram: { engine: DiagramEngine; source: string }) => ReadingPageDiagram | null
}

/**
 * What a figure adds to the page besides the base64 of its picture, in UTF-8 bytes, with room to
 * spare: the `<figure>`, the `<img>` with its size and words, `<details>` and «Текст схемы» around
 * the text of the diagram, which the page carries either way. About 200 bytes now.
 */
const FIGURE_MARKUP_BYTES = 512

/**
 * The pictures of the diagrams of one page (СД7): a figure with the SVG as a `data:` picture on
 * white — no script, within the CSP of pages — and its text under «Текст схемы», which the check of
 * secrets of the page reads too. Up to `diagramLimits.pageBytes` of base64 a page, and no more than
 * `room` bytes the page grows by them: from the first picture past either on, the blocks stay code.
 */
function diagramFigures(
  diagrams: NonNullable<ReadingPageInput['diagrams']>,
  room: number,
): DiagramRender {
  let spent = 0
  let grown = 0
  let full = false
  return ({ engine, source }) => {
    if (full) return null
    const picture = diagrams({ engine, source })
    if (!picture) return null
    const base64 = Buffer.from(picture.svg, 'utf8').toString('base64')
    if (
      spent + base64.length > diagramLimits.pageBytes ||
      grown + base64.length + FIGURE_MARKUP_BYTES > room
    ) {
      full = true
      return null
    }
    spent += base64.length
    grown += base64.length + FIGURE_MARKUP_BYTES
    return createElement(
      'figure',
      { 'data-diagram': engine },
      createElement('img', {
        src: `data:image/svg+xml;base64,${base64}`,
        width: picture.width,
        height: picture.height,
        alt: DIAGRAM_PICTURE_ALT,
        loading: 'lazy',
      }),
      createElement(
        'details',
        null,
        createElement('summary', null, DIAGRAM_TEXT_SUMMARY),
        createElement('pre', null, createElement('code', null, source)),
      ),
    )
  }
}

/** The bytes of a page as served: UTF-8, as every caller checks it against `pageLimits`. */
const utf8Bytes = (html: string) => new TextEncoder().encode(html).byteLength

/**
 * The HTML of a page for reading. A document stands alone here: a link to another document of the
 * chat becomes its words, a picture of the chat by name becomes its words too — only a `data:`
 * picture inside the text is drawn.
 */
export async function readingPage({
  title,
  markdown,
  framed = false,
  diagrams,
}: ReadingPageInput): Promise<string> {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const page = (diagram?: DiagramRender) =>
    `<!doctype html>${renderToStaticMarkup(pageElement({ title, markdown, framed, diagram }))}`
  if (!diagrams) return page()
  // The pictures never cost a page that fits without them its publication
  // (docs/plan/113-document-diagrams.md, СД7): `pageLimits.contentBytes` holds the page with them.
  // Most pages fit with every picture up to `pageBytes` — drawn once. One that does not gets the
  // pictures that fit in the room its text leaves; and should it still not fit, no picture at all —
  // its diagrams are code, as before the pictures. Drawn or not, a diagram cut here is not pending.
  const pictured = page(diagramFigures(diagrams, Number.POSITIVE_INFINITY))
  if (utf8Bytes(pictured) <= pageLimits.contentBytes) return pictured
  const plain = page()
  const room = pageLimits.contentBytes - utf8Bytes(plain)
  if (room <= 0) return plain
  const fitted = page(diagramFigures(diagrams, room))
  return utf8Bytes(fitted) <= pageLimits.contentBytes ? fitted : plain
}

/** The tree of a page for reading; `diagram` — the pictures of its diagrams, none — code. */
function pageElement({
  title,
  markdown,
  framed,
  diagram,
}: {
  title: string
  markdown: string
  framed: boolean
  diagram?: DiagramRender
}): ReactElement {
  const article = documentMarkdownElement({
    text: markdown,
    documents: new Set<string>(),
    imageSrc: () => null,
    documentLinks: false,
    // A page for reading is a page of a site of pages: its links from the root stay (Дер20).
    treeLinks: !framed,
    ...(framed ? { anchorBase: 'about:srcdoc' } : {}),
    ...(diagram ? { diagram } : {}),
  })
  return createElement(
    'html',
    { lang: 'ru' },
    createElement(
      'head',
      null,
      createElement('meta', { charSet: 'utf-8' }),
      createElement('meta', { name: 'viewport', content: 'width=device-width, initial-scale=1' }),
      createElement('meta', { name: 'robots', content: 'noindex, nofollow' }),
      createElement('title', null, title),
      createElement('style', { dangerouslySetInnerHTML: { __html: READING_PAGE_CSS } }),
    ),
    createElement(
      'body',
      null,
      createElement('main', null, createElement('article', null, article)),
    ),
  )
}
