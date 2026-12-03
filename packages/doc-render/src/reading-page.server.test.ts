import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { DocumentMarkdown } from './document-markdown.ts'
import { readingPage } from './reading-page.ts'

// The page for reading is drawn in Next's route layer, where `react` of this package is the
// react-server copy and `react-dom/server` renders with its own: a hook called on that path finds
// no dispatcher and throws (docs/plan/113-document-diagrams.md, СД7). Here this package's `react`
// is the real one with every hook throwing, while react-dom/server, loaded by Node as a dependency,
// keeps the real one — the same split.
vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  const hookless = Object.fromEntries(
    Object.entries(real).map(([name, value]) => [
      name,
      /^use([A-Z]|$)/.test(name) && typeof value === 'function'
        ? () => {
            throw new Error(`${name} on the server path of the page for reading`)
          }
        : value,
    ]),
  )
  return { ...hookless, default: hookless }
})

const MARKDOWN = [
  '# Процесс',
  '',
  'См. [раздел](#цены), [прайс](02-цены.md), [услуги](/uslugi) и [сайт](https://example.ru/).',
  '',
  '## Цены',
  '',
  '```mermaid',
  'flowchart LR',
  '  A --> B',
  '```',
  '',
  '```puml',
  'Alice -> Bob',
  '```',
  '',
  '```ts',
  'const a = 1',
  '```',
].join('\n')

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"></svg>'

describe('the page for reading on the server path', () => {
  it('calls no hook, with pictures and links, framed or published', async () => {
    const diagrams = ({ engine }: { engine: string }) =>
      engine === 'mermaid' ? { svg: SVG, width: 40, height: 30 } : null
    const published = await readingPage({ title: 'Процесс', markdown: MARKDOWN, diagrams })
    expect(published).toContain('<figure data-diagram="mermaid">')
    expect(published).toContain('<pre><code>Alice -&gt; Bob\n</code></pre>')
    expect(published).toContain('<a href="#doc-цены">раздел</a>')
    expect(published).toContain('<a href="/uslugi">услуги</a>')
    const framed = await readingPage({ title: 'Процесс', markdown: MARKDOWN, framed: true })
    expect(framed).toContain('<a href="about:srcdoc#doc-цены">раздел</a>')
  })

  it('would catch a hook there: the cabinet’s component keeps its one and throws here', () => {
    expect(() =>
      renderToStaticMarkup(
        createElement(DocumentMarkdown, {
          text: MARKDOWN,
          documents: new Set<string>(),
          imageSrc: () => null,
        }),
      ),
    ).toThrow(/useMemo on the server path/)
  })
})
