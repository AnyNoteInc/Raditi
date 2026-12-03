import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Element, Root } from 'hast'
import { describe, expect, it } from 'vitest'

import { sectionMarkdownProblem } from '@repo/domain/pages'

import {
  ArtifactSectionMarkdown,
  artifactSectionText,
  DocumentMarkdown,
  documentMarkdownElement,
} from './document-markdown.ts'
import { rehypeDocumentRules } from './rules.ts'

const rules = {
  documents: new Set(['02-цены.md', 'Сводка.html']),
  imageSrc: (name: string) => (name === 'схема.png' ? '/api/tasks/t/files/f/image' : null),
}

/** What the tab draws, as HTML. */
const drawn = (text: string) =>
  renderToStaticMarkup(createElement(DocumentMarkdown, { text, ...rules }))

const HARMFUL = [
  '<script>alert(1)</script>',
  '<img src=x onerror="alert(1)">',
  '[a](javascript:alert(1))',
  '[a](JAVASCRIPT:alert(1))',
  '[a](data:text/html,<script>alert(1)</script>)',
  '[a](//evil.example/x)',
  '![x](https://evil.example/track.png)',
  '![x](//evil.example/t.png)',
  '![x](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+)',
  '![x](a.svg)',
  '<iframe src="https://evil.example"></iframe>',
  '<a href="https://evil.example" style="position:fixed">x</a>',
  '<div id="location" class="x">clobber</div>',
  '<form action="https://evil.example"><input name=p></form>',
  '```js onload=alert(1)\ncode\n```',
  '[x]: javascript:alert(1)\n\n[link][x]',
].join('\n\n')

describe('the rules of a text document (docs/plan/67-agent-documents.md, Д6)', () => {
  it('lets nothing harmful through', () => {
    {
      const html = drawn(HARMFUL)
      expect(html).not.toMatch(/<script|<iframe|<form|<svg|onerror|onload=|javascript:/i)
      expect(html).not.toMatch(/evil\.example/)
      expect(html).not.toMatch(/data:text|data:image\/svg/)
      expect(html).not.toMatch(/style=|class=/)
      expect(html).not.toMatch(/id="(?!doc-)/)
    }
  })

  it('keeps headings with prefixed anchors, safe links and pictures of the chat', () => {
    const text = [
      '# Цены и оплата',
      '## Способы оплаты',
      '[Наверх](#цены-и-оплата) [Цены](02-цены.md#раздел) [Сайт](https://example.com/x) [Почта](mailto:a@b.ru)',
      '![Схема](схема.png) ![Нет](нет.png)',
      '- [x] сделано',
      '| a | b |\n| - | - |\n| 1 | 2 |',
    ].join('\n\n')
    {
      const html = drawn(text)
      expect(html).toContain('<h1 id="doc-цены-и-оплата">')
      expect(html).toContain('<h2 id="doc-способы-оплаты">')
      expect(html).toContain('href="#doc-цены-и-оплата"')
      expect(html).toContain(
        'href="https://example.com/x" target="_blank" rel="noopener noreferrer nofollow"',
      )
      expect(html).toContain('(example.com)')
      expect(html).toContain('href="mailto:a@b.ru"')
      expect(html).toContain('src="/api/tasks/t/files/f/image"')
      expect(html).toContain('<span data-image-missing="">Нет</span>')
      expect(html).toContain('type="checkbox"')
      expect(html).toContain('<table>')
    }
    // A link to another document of the chat stays one, inside the tab; one it lacks is words.
    expect(drawn(text)).toContain('data-document="02-цены.md"')
    expect(drawn('[Нет](нет.md)')).toContain(
      '<span data-missing-document="" title="Такого документа в чате нет.">Нет</span>',
    )
  })

  it('breaks the line at a <br> of the text instead of gluing the words', () => {
    expect(drawn('окно.<br>Вторая')).toContain('<p>окно.<br/>\nВторая</p>')
    expect(drawn('| Часы |\n| --- |\n| 10:00–18:00<br/>(обед) |')).toContain(
      '<td>10:00–18:00<br/>\n(обед)</td>',
    )
    expect(drawn('**жирно<BR />дальше**')).toContain('<strong>жирно<br/>\nдальше</strong>')
    // Raw HTML is still skipped: a <br> on a line of its own, and any other tag.
    expect(drawn('<br>\n\nТекст <b>тег</b>').trim()).toBe('<p>Текст тег</p>')
  })

  it('heads the footnotes in Russian (rule 10)', () => {
    const html = drawn('НДС[^1]\n\n[^1]: Не облагается.')
    expect(html).not.toMatch(/Footnotes|Back to/i)
    expect(html).toContain('<h2 id="doc-примечания">Примечания</h2>')
    expect(html).toContain('<a href="#doc-user-content-fn-1">1</a>')
  })

  // The rule of the levels of a section (@repo/domain) against the tree that draws it.
  it('refuses a section exactly where it would draw a heading of the first or second level', () => {
    const sections = [
      'Итоги месяца\n---',
      'Итоги месяца\n===',
      '  Итоги\n   ---',
      'Две строки\nтекста\n---',
      '> Цитата\n> ---',
      '> Цитата\n---',
      '> Цитата\n===',
      '> Цитата\nещё\n---',
      '> - a\n>   ---',
      '- Пункт\n  ---',
      '- Пункт\n  ещё\n  ===',
      '1. Пункт\n   ---',
      '| только строка |\n---',
      'Текст\n\n---',
      'Текст\n***',
      'Текст\n- - -',
      '- Пункт\n---',
      '- Пункт\n===',
      '    код\n---',
      '### Заголовок\n---',
      '| а | б |\n| --- | --- |\n| 1 | 2 |\n---',
      '```\nтекст\n---\n```',
      '---\n---',
      'Текст\n    ---',
    ]
    for (const section of sections) {
      const heading = /<h[12][ >]/.test(drawn(section))
      expect({ section, refused: sectionMarkdownProblem(section) === 'heading_level' }).toEqual({
        section,
        refused: heading,
      })
    }
  })
})

// docs/plan/113-document-diagrams.md, СД1, СД10: a block of a diagram is a picture where the reader
// has one, and code — the very HTML of before — where it has none.
describe('the blocks of diagrams', () => {
  const FLOW = 'flowchart LR\n  A --> B'
  const fenced = (language: string, body = FLOW) => `\`\`\`${language}\n${body}\n\`\`\``

  /** What the tab draws with a picture for every block it is asked about, and what it was asked. */
  const withPictures = (text: string) => {
    const asked: { engine: string; source: string }[] = []
    const html = renderToStaticMarkup(
      createElement(DocumentMarkdown, {
        text,
        ...rules,
        diagram: (diagram) => {
          asked.push(diagram)
          return createElement('figure', { 'data-picture': diagram.engine })
        },
      }),
    )
    return { html, asked }
  }

  it('marks only the blocks of mermaid, plantuml, puml and uml', () => {
    for (const [language, engine] of [
      ['mermaid', 'mermaid'],
      ['Mermaid', 'mermaid'],
      ['plantuml', 'plantuml'],
      ['puml', 'plantuml'],
      ['uml', 'plantuml'],
    ] as const)
      expect(withPictures(fenced(language)).asked).toEqual([{ engine, source: `${FLOW}\n` }])
    for (const language of ['', 'js', 'text', 'mermaidx', 'graphviz', 'html'])
      expect(withPictures(fenced(language)).asked).toEqual([])
    // Inline code and an indented block name no language.
    expect(withPictures('`mermaid` и\n\n    flowchart LR').asked).toEqual([])
  })

  it('marks the tree itself: the rules read the language before they drop its class', () => {
    const code = (language: string): Element => ({
      type: 'element',
      tagName: 'code',
      properties: { className: [`language-${language}`] },
      children: [{ type: 'text', value: `${FLOW}\n` }],
    })
    const tree: Root = {
      type: 'root',
      children: ['puml', 'js'].map((language) => ({
        type: 'element',
        tagName: 'pre',
        properties: {},
        children: [code(language)],
      })),
    }
    rehypeDocumentRules({ documents: new Set(), imageSrc: () => null, documentLinks: false })(tree)
    const [diagram, js] = tree.children as Element[]
    expect(diagram!.properties).toEqual({ dataDiagram: 'plantuml' })
    expect(js!.properties).toEqual({})
    expect((diagram!.children[0] as Element).properties).toEqual({})
  })

  it('draws code without a picture: no mark, the HTML of before', () => {
    const text = `Схема:\n\n${fenced('mermaid')}\n\n${fenced('js', 'const a = 1')}`
    const before = drawn(text)
    expect(before).toContain('<pre><code>flowchart LR\n  A --&gt; B\n</code></pre>')
    expect(before).toContain('<pre><code>const a = 1\n</code></pre>')
    expect(before).not.toContain('data-diagram')
    const none = renderToStaticMarkup(
      createElement(DocumentMarkdown, { text, ...rules, diagram: () => null }),
    )
    expect(none).toBe(before)
  })

  it('puts the picture in place of the block, and leaves other code as it was', () => {
    const { html } = withPictures(
      `Схема:\n\n${fenced('mermaid')}\n\n${fenced('js', 'const a = 1')}`,
    )
    expect(html).toContain('<figure data-picture="mermaid"></figure>')
    expect(html).not.toContain('flowchart')
    expect(html).toContain('<pre><code>const a = 1\n</code></pre>')
    const section = renderToStaticMarkup(
      createElement(ArtifactSectionMarkdown, {
        text: fenced('uml'),
        diagram: ({ engine }) => createElement('figure', { 'data-picture': engine }),
      }),
    )
    expect(section).toBe('<figure data-picture="plantuml"></figure>')
  })

  // The page for reading renders the tree without the hook of the component (СД7): the same HTML.
  it('draws the very HTML of the component as a plain element, without its hook', () => {
    const text = `[Цены](02-цены.md) и [раздел](#схема)\n\n${fenced('mermaid')}\n\n${fenced('js')}`
    const diagram = ({ engine }: { engine: string }) =>
      createElement('figure', { 'data-picture': engine })
    expect(
      renderToStaticMarkup(documentMarkdownElement({ text, ...rules, diagram, treeLinks: true })),
    ).toBe(
      renderToStaticMarkup(
        createElement(DocumentMarkdown, { text, ...rules, diagram, treeLinks: true }),
      ),
    )
  })

  it('keeps the text of a diagram in the text of a section: a note quotes it', () => {
    expect(artifactSectionText(`До\n\n${fenced('mermaid')}\n\nПосле`)).toContain(FLOW)
  })

  it('lets nothing harmful through a block of a diagram when no picture is given', () => {
    const text = [
      HARMFUL,
      fenced('mermaid', '<svg onload=alert(1)><image href="data:image/svg+xml;base64,PHN2Zz4="/>'),
      fenced('plantuml', '<style>body{}</style> <span class="x" style="color:red">'),
    ].join('\n\n')
    const html = drawn(text)
    expect(html).not.toMatch(/<script|<iframe|<form|<svg|<image|<style|onerror=|javascript:/i)
    expect(html).not.toMatch(/<figure|<img[^>]*data:image\/svg|data-diagram/)
    // Inside a tag: the words of the code are text, escaped.
    expect(html).not.toMatch(/<[^>]*\s(?:style|class|onload)=/)
    expect(html).toContain('<pre><code>&lt;svg onload=alert(1)&gt;')
  })
})
