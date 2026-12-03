import { describe, expect, it, vi } from 'vitest'

import { diagramDrawJobSchema } from '@repo/domain'
import { artifactRenderLimits } from '@repo/domain/artifacts'

import {
  DIAGRAM_RETRY_MS,
  diagramKey,
  diagramRendersOf,
  diagramRetryWindow,
  enqueueDiagramDraw,
  markdownDiagramPictures,
  saveDiagramRender,
} from './diagram-renders.ts'

// The cache of the pictures of diagrams, whoever shows them (docs/plan/113-document-diagrams.md,
// СД2, СД3, СД5, СД7).

const workspaceId = '0199b2f4-6c1e-7a52-9f3d-2b8e4c7d1a61'

interface Row {
  workspaceId: string
  sourceSha256: string
  engine: string
  ok: boolean
  svg: string | null
  width: number | null
  height: number | null
  reason: string | null
  errorLine: number | null
  errorMessage: string | null
  createdAt: Date
}

const drawn = (key: string, svg = '<svg/>'): Row => ({
  workspaceId,
  sourceSha256: key,
  engine: 'mermaid',
  ok: true,
  svg,
  width: 40,
  height: 30,
  reason: null,
  errorLine: null,
  errorMessage: null,
  createdAt: new Date(),
})

const failed = (key: string): Row => ({
  ...drawn(key),
  ok: false,
  svg: null,
  width: null,
  height: null,
  reason: 'parse',
  errorLine: 2,
  errorMessage: 'Parse error on line 2',
})

function fakeDb(rows: Row[] = []) {
  return {
    chatDiagramRender: {
      createMany: vi.fn(async () => ({ count: 1 })),
      findMany: vi.fn(async (args: { where: { sourceSha256: { in: string[] } } }) =>
        rows.filter((row) => args.where.sourceSha256.in.includes(row.sourceSha256)),
      ),
      findUnique: vi.fn(async () => null),
    },
    outboxEvent: { createMany: vi.fn(async () => ({ count: 1 })) },
  }
}

type Written = { data: { type: string; payload: unknown; dedupeKey: string }[] }
const writtenOf = (db: ReturnType<typeof fakeDb>) =>
  db.outboxEvent.createMany.mock.calls.map((call) => (call as unknown as [Written])[0].data[0]!)

describe('the key of a text', () => {
  it('is the same with or without trailing blanks, for both engines', () => {
    for (const engine of ['mermaid', 'plantuml'] as const) {
      const key = diagramKey(engine, 'flowchart LR\n  A --> B')
      expect(diagramKey(engine, 'flowchart LR\n  A --> B\n')).toBe(key)
      expect(diagramKey(engine, 'flowchart LR\n  A --> B  \n\n')).toBe(key)
      expect(diagramKey(engine, 'flowchart LR\r\n  A --> B\r\n')).toBe(key)
      expect(key).toMatch(/^[0-9a-f]{64}$/)
    }
  })

  it('differs by the engine and by the text the engine sees', () => {
    const text = 'Alice -> Bob'
    expect(diagramKey('mermaid', text)).not.toBe(diagramKey('plantuml', text))
    expect(diagramKey('mermaid', 'flowchart LR\n  A --> B')).not.toBe(
      diagramKey('mermaid', 'flowchart LR\n  A --> C'),
    )
    // A directive is cut before the engine: the same picture.
    expect(diagramKey('mermaid', '%%{init: {"theme": "dark"}}%%\nflowchart LR')).toBe(
      diagramKey('mermaid', '\nflowchart LR'),
    )
  })
})

describe('keeping a result', () => {
  const key = diagramKey('mermaid', 'flowchart LR')

  it('keeps a picture and an error of the text, once', async () => {
    const db = fakeDb()
    const result = { ok: true as const, svg: '<svg/>', width: 4, height: 3, type: 'flowchart-v2' }
    expect(
      await saveDiagramRender(db as never, { workspaceId, key, engine: 'mermaid', result }),
    ).toBe(true)
    expect(db.chatDiagramRender.createMany).toHaveBeenCalledWith({
      data: [
        {
          workspaceId,
          sourceSha256: key,
          engine: 'mermaid',
          ok: true,
          svg: '<svg/>',
          width: 4,
          height: 3,
        },
      ],
      skipDuplicates: true,
    })
    for (const reason of ['parse', 'render', 'too_large'] as const)
      expect(
        await saveDiagramRender(db as never, {
          workspaceId,
          key,
          engine: 'mermaid',
          result: { ok: false, reason, line: null, message: 'x' },
        }),
      ).toBe(true)
    expect(db.chatDiagramRender.createMany).toHaveBeenCalledTimes(4)
  })

  it('never keeps a timeout: the next window draws the text again (СД5)', async () => {
    const db = fakeDb()
    expect(
      await saveDiagramRender(db as never, {
        workspaceId,
        key,
        engine: 'plantuml',
        result: { ok: false, reason: 'timeout', line: null, message: 'Timed out' },
      }),
    ).toBe(false)
    expect(db.chatDiagramRender.createMany).not.toHaveBeenCalled()
  })
})

describe('reading many kept texts', () => {
  it('reads them in one query, by key, and none for no keys', async () => {
    const [a, b] = [diagramKey('mermaid', 'a'), diagramKey('mermaid', 'b')]
    const db = fakeDb([drawn(a)])
    const kept = await diagramRendersOf(db as never, { workspaceId, keys: [a, b, a] })
    expect([...kept.keys()]).toEqual([a])
    expect(db.chatDiagramRender.findMany).toHaveBeenCalledTimes(1)
    expect(db.chatDiagramRender.findMany).toHaveBeenCalledWith({
      where: { workspaceId, sourceSha256: { in: [a, b] } },
    })
    expect((await diagramRendersOf(db as never, { workspaceId, keys: [] })).size).toBe(0)
    expect(db.chatDiagramRender.findMany).toHaveBeenCalledTimes(1)
  })
})

describe('asking core to draw a text (СД3)', () => {
  it('puts diagram.draw with the text, one a text and window', async () => {
    const db = fakeDb()
    const source = 'flowchart LR\n  A --> B'
    const key = diagramKey('mermaid', source)
    const now = new Date('2026-12-03T12:00:10.000Z')
    await enqueueDiagramDraw(db as never, { workspaceId, key, engine: 'mermaid', source, now })
    const [row] = writtenOf(db)
    expect(row).toMatchObject({
      topic: 'diagram-draws',
      type: 'diagram.draw',
      dedupeKey: `diagram.draw:${workspaceId}:${key}:${diagramRetryWindow(now)}`,
    })
    expect(diagramDrawJobSchema.parse(row!.payload)).toEqual({
      workspaceId,
      engine: 'mermaid',
      source,
    })
    expect(diagramRetryWindow(new Date(now.getTime() + DIAGRAM_RETRY_MS))).toBe(
      diagramRetryWindow(now) + 1,
    )
  })
})

describe('the pictures of a Markdown text (СД7–СД9)', () => {
  const ok = 'flowchart LR\n  A --> B'
  const wrong = 'flowchart LR\n  A -->'
  const fresh = 'Alice -> Bob'
  const markdown = [
    '# Документ',
    '```mermaid',
    ok,
    '```',
    '```mermaid',
    wrong,
    '```',
    '```puml',
    fresh,
    '```',
    // The same text again: one key, one job.
    '```plantuml',
    fresh,
    '```',
    '```mermaid',
    '   ',
    '```',
    '```js',
    'const a = 1',
    '```',
  ].join('\n')

  it('finds a picture by the text the tree gives, counts and asks for what is not kept', async () => {
    const db = fakeDb([
      drawn(diagramKey('mermaid', ok), '<svg>ok</svg>'),
      failed(diagramKey('mermaid', wrong)),
    ])
    const now = new Date('2026-12-03T12:00:10.000Z')
    const pictures = await markdownDiagramPictures(db as never, {
      workspaceId,
      markdown,
      now,
      enqueue: true,
    })
    expect(db.chatDiagramRender.findMany).toHaveBeenCalledTimes(1)
    expect(pictures.picture({ engine: 'mermaid', source: `${ok}\n` })).toEqual({
      svg: '<svg>ok</svg>',
      width: 40,
      height: 30,
    })
    // An error is kept, not pending: the block is code.
    expect(pictures.picture({ engine: 'mermaid', source: `${wrong}\n` })).toBeNull()
    expect(pictures.picture({ engine: 'plantuml', source: fresh })).toBeNull()
    expect(pictures.picture({ engine: 'plantuml', source: ok })).toBeNull()
    expect(pictures.pending).toBe(1)
    expect(writtenOf(db).map((row) => row.payload)).toEqual([
      { workspaceId, engine: 'plantuml', source: fresh },
    ])
  })

  it('asks nothing without enqueue, and at most maxEnqueue', async () => {
    const many = Array.from(
      { length: 5 },
      (_, n) => `\`\`\`mermaid\nflowchart LR\n  A --> B${n}\n\`\`\``,
    )
    const quiet = fakeDb()
    expect(
      (
        await markdownDiagramPictures(quiet as never, {
          workspaceId,
          markdown: many.join('\n\n'),
          enqueue: false,
        })
      ).pending,
    ).toBe(5)
    expect(quiet.outboxEvent.createMany).not.toHaveBeenCalled()
    const capped = fakeDb()
    const pictures = await markdownDiagramPictures(capped as never, {
      workspaceId,
      markdown: many.join('\n\n'),
      enqueue: true,
      maxEnqueue: 2,
    })
    expect(pictures.pending).toBe(5)
    expect(writtenOf(capped)).toHaveLength(2)
  })

  it('never asks for a text past the bound of the renderer, nor waits for it', async () => {
    const db = fakeDb()
    const huge = `flowchart LR\n${'  A --> B\n'.repeat(artifactRenderLimits.diagramChars / 10)}`
    const pictures = await markdownDiagramPictures(db as never, {
      workspaceId,
      markdown: `\`\`\`mermaid\n${huge}\n\`\`\``,
      enqueue: true,
    })
    expect(pictures.pending).toBe(0)
    expect(db.chatDiagramRender.findMany).not.toHaveBeenCalled()
    expect(db.outboxEvent.createMany).not.toHaveBeenCalled()
  })
})
