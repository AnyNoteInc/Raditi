import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { pageLimits } from '@repo/domain/pages/limits'

import { DocumentMarkdown } from './document-markdown.ts'
import {
  DIAGRAM_PICTURE_ALT,
  DIAGRAM_TEXT_SUMMARY,
  READING_PAGE_CSS,
  readingPage,
} from './reading-page.ts'

const MARKDOWN = [
  '# Аудит <сайта>',
  '',
  '## Цены',
  '',
  'См. [раздел](#цены), [прайс](02-цены.md) и [сайт](https://example.ru/price).',
  '',
  '![схема](схема.png) ![точка](data:image/png;base64,iVBORw0KGgo=)',
  '',
  '<script>alert(1)</script>',
  '',
  '| Услуга | Цена |',
  '| --- | ---: |',
  '| Правка | 50 ₽ |',
].join('\n')

describe('the page for reading (docs/plan/69-pages.md, Ст11)', () => {
  it('is the tree of the tab, standing alone, in its own style', async () => {
    const html = await readingPage({ title: 'Аудит <сайта>', markdown: MARKDOWN })
    const body = renderToStaticMarkup(
      createElement(DocumentMarkdown, {
        text: MARKDOWN,
        documents: new Set<string>(),
        imageSrc: () => null,
        documentLinks: false,
        treeLinks: true,
      }),
    )
    expect(html).toBe(
      '<!doctype html><html lang="ru"><head><meta charSet="utf-8"/>' +
        '<meta name="viewport" content="width=device-width, initial-scale=1"/>' +
        '<meta name="robots" content="noindex, nofollow"/><title>Аудит &lt;сайта&gt;</title>' +
        `<style>${READING_PAGE_CSS}</style></head><body><main><article>${body}</article></main></body></html>`,
    )
  })

  it('draws what a document holds and nothing it should not', async () => {
    const html = await readingPage({ title: 'Аудит', markdown: MARKDOWN })
    expect(html).toContain('<h1 id="doc-аудит-сайта">')
    expect(html).toContain('<h2 id="doc-цены">Цены</h2>')
    expect(html).toContain('<a href="#doc-цены">раздел</a>')
    // A document of the chat is its words here, a picture of the chat by name — its words too.
    expect(html).toContain('<span>прайс</span>')
    expect(html).toContain('<span data-image-missing="">схема</span>')
    expect(html).toContain('src="data:image/png;base64,iVBORw0KGgo="')
    expect(html).toContain(
      '<a href="https://example.ru/price" target="_blank" rel="noopener noreferrer nofollow">сайт<span data-host=""> (example.ru)</span></a>',
    )
    // The alignment of a column is the one style react-markdown writes itself, from `align`.
    expect(html).toContain('<td style="text-align:right">50 ₽</td>')
    expect(html.slice(html.indexOf('<body>'))).not.toContain('data-missing-document')
    expect(html).not.toMatch(/<script|alert/)
  })

  it('loads nothing: no address in its style', () => {
    expect(READING_PAGE_CSS).not.toMatch(/url\(|@import|https?:/)
  })

  // docs/plan/73-pages-sites.md, Дер20: a page of a site links to the pages of its site.
  it('keeps a link from the root of its site a link in the same window, and the tab does not', async () => {
    const markdown =
      '[Услуги](/uslugi) [Ремонт](/uslugi/remont#cena) [не путь](/Uslugi) [наружу](https://example.ru/)'
    const page = await readingPage({ title: 'Главная', markdown })
    expect(page).toContain('<a href="/uslugi">Услуги</a>')
    expect(page).toContain('<a href="/uslugi/remont#cena">Ремонт</a>')
    expect(page).not.toContain('href="/Uslugi"')
    expect(page).toContain('target="_blank"')
    const tab = renderToStaticMarkup(
      createElement(DocumentMarkdown, {
        text: markdown,
        documents: new Set<string>(),
        imageSrc: () => null,
      }),
    )
    expect(tab).not.toContain('href="/uslugi"')
  })

  // A page in the cabinet's frame `srcdoc` reads its links from the cabinet's address: a link to a
  // heading stays in the frame, a link from the root of a site is words.
  it('keeps a framed page on itself, and the published one as it was', async () => {
    const markdown =
      '## Цены\n\nСм. [раздел](#цены) и [Ремонт](/uslugi/remont).\n\nНДС[^1]\n\n[^1]: Нет.'
    const framed = await readingPage({ title: 'Аудит', markdown, framed: true })
    expect(framed).toContain('<a href="about:srcdoc#doc-цены">раздел</a>')
    expect(framed).toContain('<span>Ремонт</span>')
    expect(framed).toContain('href="about:srcdoc#doc-user-content-fn-1"')
    expect(framed).not.toMatch(/href="[#/]/)
    const published = await readingPage({ title: 'Аудит', markdown })
    expect(published).toContain('<a href="#doc-цены">раздел</a>')
    expect(published).toContain('<a href="/uslugi/remont">Ремонт</a>')
    expect(published).not.toContain('about:srcdoc')
  })
})

// docs/plan/113-document-diagrams.md, СД7: the page carries the pictures of its diagrams itself.
describe('the diagrams of a page for reading', () => {
  const FLOW = 'flowchart LR\n  A --> B'
  const SEQ = 'Alice -> Bob'
  const markdown = `# Процесс\n\nКак идёт заказ:\n\n\`\`\`mermaid\n${FLOW}\n\`\`\`\n\n\`\`\`puml\n${SEQ}\n\`\`\``
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><text>Заказ</text></svg>'
  const base64 = (svg: string) => Buffer.from(svg, 'utf8').toString('base64')

  it('draws a kept picture on white with its text under «Текст схемы», and the rest as code', async () => {
    const asked: { engine: string; source: string }[] = []
    const html = await readingPage({
      title: 'Процесс',
      markdown,
      diagrams: (diagram) => {
        asked.push(diagram)
        return diagram.engine === 'mermaid' ? { svg: SVG, width: 40, height: 30 } : null
      },
    })
    expect(asked).toEqual([
      { engine: 'mermaid', source: `${FLOW}\n` },
      { engine: 'plantuml', source: `${SEQ}\n` },
    ])
    expect(html).toContain(
      `<figure data-diagram="mermaid"><img src="data:image/svg+xml;base64,${base64(SVG)}" width="40" height="30" alt="${DIAGRAM_PICTURE_ALT}" loading="lazy"/>` +
        `<details><summary>${DIAGRAM_TEXT_SUMMARY}</summary><pre><code>flowchart LR\n  A --&gt; B\n</code></pre></details></figure>`,
    )
    expect(DIAGRAM_PICTURE_ALT).toBe('Схема')
    expect(DIAGRAM_TEXT_SUMMARY).toBe('Текст схемы')
    // Not drawn: code, without a mark.
    expect(html).toContain('<pre><code>Alice -&gt; Bob\n</code></pre>')
    // The SVG goes as a picture, never as markup of the page; no script anyway.
    expect(html).not.toMatch(/<svg|<script/)
    expect(READING_PAGE_CSS).toContain('figure[data-diagram]>img{')
  })

  it('carries up to 1 MiB of pictures in base64, then code from the first that does not fit', async () => {
    // Three pictures of 400 KiB in base64 each: the third would pass the bound.
    const big = `<svg>${'x'.repeat((400 * 1024 * 3) / 4 - 11)}</svg>`
    expect(base64(big).length).toBe(400 * 1024)
    const blocks = [1, 2, 3, 4].map((n) => `\`\`\`mermaid\nflowchart LR\n  A --> B${n}\n\`\`\``)
    const html = await readingPage({
      title: 'Много схем',
      markdown: blocks.join('\n\n'),
      diagrams: ({ source }) =>
        source.includes('B4')
          ? { svg: SVG, width: 40, height: 30 }
          : { svg: big, width: 800, height: 600 },
    })
    expect(html.match(/<figure data-diagram/g)).toHaveLength(2)
    expect(html).toContain('<pre><code>flowchart LR\n  A --&gt; B3\n</code></pre>')
    // A small one after the first that did not fit is code too: the page stops at the bound.
    expect(html).toContain('<pre><code>flowchart LR\n  A --&gt; B4\n</code></pre>')
  })

  it('without pictures is the page of before, and lets nothing of the agent pass as one', async () => {
    const injected = [
      '```mermaid\n<svg onload=alert(1)></svg>\n```',
      '![x](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+)',
      '<figure data-diagram="mermaid"><img src="data:image/svg+xml;base64,PHN2Zz4="></figure>',
    ].join('\n\n')
    const html = await readingPage({ title: 'Аудит', markdown: injected })
    const body = html.slice(html.indexOf('<body>'))
    expect(body).not.toMatch(/<svg|<figure|data:image\/svg|data-diagram/)
    // Inside a tag: the words of the code are text, escaped.
    expect(body).not.toMatch(/<[^>]*\s(?:style|class|onload)=/)
    expect(html).toBe(
      await readingPage({ title: 'Аудит', markdown: injected, diagrams: () => null }),
    )
  })
})

// docs/plan/113-document-diagrams.md, СД7: pictures never cost a page that fits without them its
// publication — every caller refuses a page over `pageLimits.contentBytes` as `too_large`.
// Pages of about 2 MiB, drawn up to three times each: slow on a loaded machine.
describe('the pictures of a page within its bytes', () => {
  const bytes = (html: string) => new TextEncoder().encode(html).byteLength
  const figures = (html: string) => html.match(/<figure data-diagram/g)?.length ?? 0
  /** Paragraphs of Cyrillic: two bytes a letter, so a count of characters would miss half. */
  const text = (kib: number) =>
    Array.from({ length: Math.round(kib / 10) }, () => 'Щ'.repeat(5 * 1024)).join('\n\n')
  const blocks = (count: number) =>
    Array.from({ length: count }, (_, n) => `\`\`\`mermaid\nflowchart LR\n  A --> B${n}\n\`\`\``)
  /** An SVG whose base64 is `kib` KiB. */
  const svgOf = (kib: number) => `<svg>${'x'.repeat((kib * 1024 * 3) / 4 - 11)}</svg>`
  const page = (markdown: string, svg: string) =>
    readingPage({ title: 'Отчёт', markdown, diagrams: () => ({ svg, width: 800, height: 600 }) })

  it('keeps the pictures that fit in the room the text leaves, and the rest as code', async () => {
    // About 1.3 MiB of text and five pictures of 200 KiB in base64: all five are within
    // `pageBytes`, but would take the page past 2 MiB.
    const markdown = [text(1300), ...blocks(5)].join('\n\n')
    const plain = await readingPage({ title: 'Отчёт', markdown })
    expect(markdown.length).toBeLessThan(pageLimits.contentBytes / 2)
    expect(bytes(plain)).toBeGreaterThan(1.25 * 1024 * 1024)
    const html = await page(markdown, svgOf(200))
    expect(bytes(html)).toBeLessThanOrEqual(pageLimits.contentBytes)
    expect(figures(html)).toBe(3)
    expect(html).toContain('<pre><code>flowchart LR\n  A --&gt; B3\n</code></pre>')
    expect(html).toContain('<pre><code>flowchart LR\n  A --&gt; B4\n</code></pre>')
  }, 60_000)

  it('is the page without pictures when not even the first fits, or the text alone is too large', async () => {
    const tight = [text(1900), ...blocks(2)].join('\n\n')
    const tightPage = await page(tight, svgOf(300))
    expect(figures(tightPage)).toBe(0)
    expect(tightPage).toBe(await readingPage({ title: 'Отчёт', markdown: tight }))
    expect(bytes(tightPage)).toBeLessThanOrEqual(pageLimits.contentBytes)
    // Too large without pictures: the very page of before, which its callers refuse as before.
    const large = [text(2100), ...blocks(1)].join('\n\n')
    const largePage = await page(large, svgOf(1))
    expect(largePage).toBe(await readingPage({ title: 'Отчёт', markdown: large }))
    expect(bytes(largePage)).toBeGreaterThan(pageLimits.contentBytes)
  }, 60_000)
})
