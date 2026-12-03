import { describe, expect, it } from 'vitest'

import {
  artifactDiagramPlaceSchema,
  artifactDiagramRenderResponseSchema,
  diagramEngineOf,
  diagramErrorLine,
  diagramErrorRu,
  diagramPngLimits,
  diagramPngRequestSchema,
  diagramPngResponseSchema,
  messageDiagrams,
  diagramSourceFor,
  normalizeDiagramFor,
  normalizeDiagramSource,
  replaceMessageDiagrams,
} from './diagram.ts'
import { diagramLimits } from './limits.ts'

// The text of a diagram before the engine, and its error (docs/plan/88-artifacts.md, §7.13, 88.24).

describe('the text of a diagram before Mermaid', () => {
  it('drops a fence, no-break spaces and formatting tags, keeps <br> and arrows', () => {
    expect(
      normalizeDiagramSource(
        '```mermaid\nflowchart LR\n  A[<b>Заказ</b> клиента<br>сайт] --> B{{<i>Оплата</i>}}\n  C <|-- D\n```',
      ),
    ).toBe('flowchart LR\n  A[Заказ клиента<br>сайт] --> B{{Оплата}}\n  C <|-- D')
  })

  it('cuts every directive: it would change the labels, the font and the CSS', () => {
    expect(
      normalizeDiagramSource(
        '%%{init: {"htmlLabels": true, "themeCSS": "@import url(//x)"}}%%\nflowchart LR\n  A --> B %%{wrap}%%',
      ),
    ).toBe('\nflowchart LR\n  A --> B ')
  })

  it('keeps only the title of a frontmatter, never its config', () => {
    expect(
      normalizeDiagramSource(
        '---\ntitle: Путь клиента\nconfig:\n  theme: dark\n  fontFamily: Comic\n---\nflowchart LR\n  A --> B',
      ),
    ).toBe('---\ntitle: Путь клиента\n---\nflowchart LR\n  A --> B')
    expect(normalizeDiagramSource('---\nconfig:\n  look: handDrawn\n---\nflowchart LR\n  A')).toBe(
      'flowchart LR\n  A',
    )
  })

  it('never cuts a tag across lines', () => {
    expect(normalizeDiagramSource('flowchart LR\n  A[a <span\n  B]')).toBe(
      'flowchart LR\n  A[a <span\n  B]',
    )
  })
})

describe('the error of a diagram', () => {
  it('names the line when Mermaid named one, and says it in Russian for people', () => {
    expect(diagramErrorLine('Parse error on line 3:\n...A -->\n---^')).toBe(3)
    expect(
      diagramErrorLine('Edge limit exceeded. 201 edges found, but the limit is 200.'),
    ).toBeNull()
    expect(diagramErrorRu(3)).toBe('Схема не нарисована: ошибка в строке 3')
    expect(diagramErrorRu(null)).toBe('Схема не нарисована: в тексте ошибка')
  })

  it('bounds what the route answers', () => {
    expect(
      artifactDiagramRenderResponseSchema.safeParse({
        ok: false,
        reason: 'parse',
        line: 2,
        message: 'Parse error on line 2',
      }).success,
    ).toBe(true)
    expect(
      artifactDiagramRenderResponseSchema.safeParse({
        ok: true,
        svg: '<svg/>',
        width: 0,
        height: 1,
        type: 'x',
      }).success,
    ).toBe(false)
  })
})

// The diagrams of an answer in the chat (docs/plan/91-chat-diagrams.md, Д2, Д4).
describe('the diagrams of an answer', () => {
  it('finds the fenced blocks of Mermaid and PlantUML in their order, and no other code', () => {
    const text = [
      'Вот путь клиента:',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
      '',
      '```php',
      '<?php echo 1;',
      '```',
      '',
      '~~~~puml',
      'Alice -> Bob',
      '~~~~',
      '',
      '  ```UML',
      '  class A',
      '  ```',
    ].join('\n')
    expect(messageDiagrams(text)).toEqual([
      { engine: 'mermaid', source: 'flowchart LR\n  A --> B' },
      { engine: 'plantuml', source: 'Alice -> Bob' },
      { engine: 'plantuml', source: 'class A' },
    ])
  })

  it('reads an unclosed fence to the end, and a longer fence past a shorter one', () => {
    expect(messageDiagrams('````mermaid\na\n```\nb')).toEqual([
      { engine: 'mermaid', source: 'a\n```\nb' },
    ])
    expect(messageDiagrams('```\n```mermaid\n```')).toEqual([])
  })

  it('names the engine of a language', () => {
    expect(diagramEngineOf('Mermaid')).toBe('mermaid')
    expect(diagramEngineOf('plantuml')).toBe('plantuml')
    expect(diagramEngineOf('ts')).toBeNull()
  })

  it('wraps a PlantUML text without @start, and keeps one that has it', () => {
    expect(diagramSourceFor('plantuml', 'Alice -> Bob\u00a0: Привет\r\n')).toEqual({
      text: '@startuml\nAlice -> Bob : Привет\n@enduml',
      addedLines: 1,
      empty: false,
    })
    expect(diagramSourceFor('plantuml', '@startuml\n\n@enduml')).toMatchObject({ empty: true })
    expect(diagramSourceFor('mermaid', '```mermaid\n\n```')).toMatchObject({ empty: true })
    expect(normalizeDiagramFor('plantuml', '@startmindmap\n* Корень\n@endmindmap')).toBe(
      '@startmindmap\n* Корень\n@endmindmap',
    )
    expect(normalizeDiagramFor('mermaid', '```mermaid\nflowchart LR\n```')).toBe('flowchart LR')
  })
})

// The place of a diagram in a section of a document (docs/plan/113-document-diagrams.md, СД6).
describe('the place of a diagram in a document', () => {
  const place = { artifactId: '0196abcd-0000-7000-8000-00000000000a', block: 'plan', index: 0 }

  it('names the artifact, the block and the order, with the revision for the cache only', () => {
    expect(artifactDiagramPlaceSchema.parse(place)).toEqual(place)
    expect(artifactDiagramPlaceSchema.parse({ ...place, index: 49, rev: 3 })).toEqual({
      ...place,
      index: 49,
      rev: 3,
    })
  })

  it('never takes a text, and bounds the order', () => {
    for (const wrong of [
      { ...place, source: 'flowchart LR' },
      { ...place, index: 50 },
      { ...place, index: -1 },
      { ...place, index: 1.5 },
      { ...place, rev: -1 },
      { ...place, block: '' },
      { ...place, artifactId: 'a1' },
    ])
      expect(artifactDiagramPlaceSchema.safeParse(wrong).success).toBe(false)
  })
})

describe('the bounds of the diagrams of documents (docs/plan/113-document-diagrams.md)', () => {
  it('draws two at once, carries 1 MiB a page, 12 in 45 s a publication, 5 a write', () => {
    expect(diagramLimits).toEqual({
      drawsAtOnce: 2,
      pageBytes: 1024 * 1024,
      publishDraws: 12,
      publishMs: 45_000,
      perWrite: 5,
    })
    expect(Object.isFrozen(diagramLimits)).toBe(true)
  })
})

// A diagram in Telegram as a picture (docs/plan/113-document-diagrams.md, СД15): its fence becomes
// one line of the text, and the PNG of its kept SVG is drawn by the browser worker.
describe('the diagrams of an answer replaced by lines', () => {
  const mark = (_diagram: unknown, index: number) => `[${index + 1}]`

  it('replaces each whole diagram fence in its order and keeps every other character', () => {
    const text = [
      'Вот путь клиента:',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
      'Код:',
      '```php',
      '<?php echo 1;',
      '```',
      '~~~~puml',
      'Alice -> Bob',
      '~~~~',
      'Конец.',
    ].join('\n')
    const seen: unknown[] = []
    expect(
      replaceMessageDiagrams(text, (diagram, index, raw) => {
        seen.push({ diagram, index, raw })
        return mark(diagram, index)
      }),
    ).toBe(
      [
        'Вот путь клиента:',
        '',
        '[1]',
        'Код:',
        '```php',
        '<?php echo 1;',
        '```',
        '[2]',
        'Конец.',
      ].join('\n'),
    )
    expect(seen).toEqual([
      {
        diagram: { engine: 'mermaid', source: 'flowchart LR\n  A --> B' },
        index: 0,
        raw: '```mermaid\nflowchart LR\n  A --> B\n```',
      },
      {
        diagram: { engine: 'plantuml', source: 'Alice -> Bob' },
        index: 1,
        raw: '~~~~puml\nAlice -> Bob\n~~~~',
      },
    ])
  })

  it('leaves a fence in a list or a quote, and a diagram inside other code, as they are', () => {
    const text =
      '- пункт\n  - ```mermaid\n    A\n    ```\n> ```mermaid\n> B\n> ```\n````md\n```mermaid\nC\n```\n````'
    expect(replaceMessageDiagrams(text, mark)).toBe(text)
    expect(messageDiagrams(text)).toEqual([])
  })

  it('takes an unclosed fence to the end of the text', () => {
    expect(replaceMessageDiagrams('До\n```mermaid\nflowchart LR\n  A', mark)).toBe('До\n[1]')
    expect(replaceMessageDiagrams('```mermaid', mark)).toBe('[1]')
  })

  it('keeps the line ends of a text with CRLF, and finds the diagrams messageDiagrams finds', () => {
    const text = 'Схема:\r\n```mermaid\r\nflowchart LR\r\n  A --> B\r\n```\r\nПосле\r\n'
    expect(replaceMessageDiagrams(text, mark)).toBe('Схема:\r\n[1]\r\nПосле\r\n')
    expect(messageDiagrams(text)).toEqual([
      { engine: 'mermaid', source: 'flowchart LR\n  A --> B' },
    ])
    expect(replaceMessageDiagrams('Без схем\r\n```ts\r\nx\r\n```', mark)).toBe(
      'Без схем\r\n```ts\r\nx\r\n```',
    )
  })

  it('may keep a fence as written', () => {
    const text = 'a\n```mermaid\n\n```\nb\n```uml\nA -> B\n```'
    expect(
      replaceMessageDiagrams(text, (diagram, index, raw) =>
        diagram.source.trim() === '' ? raw : mark(diagram, index),
      ),
    ).toBe('a\n```mermaid\n\n```\nb\n[2]')
  })
})

describe('the PNG of a diagram', () => {
  const request = {
    workspaceId: '0196abcd-0000-7000-8000-00000000000a',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="5"/>',
    width: 10,
    height: 5,
  }

  it('takes a clean SVG and its size, never a text or a side past the bound', () => {
    expect(diagramPngRequestSchema.parse(request)).toEqual(request)
    for (const wrong of [
      { ...request, svg: '' },
      { ...request, width: 0 },
      { ...request, height: 20_001 },
      { ...request, width: 1.5 },
      { ...request, source: 'flowchart LR' },
      { ...request, workspaceId: 'w1' },
    ])
      expect(diagramPngRequestSchema.safeParse(wrong).success).toBe(false)
  })

  it('answers base64 under the bound of Telegram with the size of the picture', () => {
    expect(
      diagramPngResponseSchema.safeParse({ png: 'iVBORw0KGgo=', width: 20, height: 10 }),
    ).toMatchObject({
      success: true,
    })
    expect(
      diagramPngResponseSchema.safeParse({ png: 'не base64', width: 20, height: 10 }).success,
    ).toBe(false)
    expect(diagramPngLimits.base64Chars).toBe(14 * 1024 * 1024)
  })
})
