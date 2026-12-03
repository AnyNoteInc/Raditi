import { diagramLimits, type ArtifactDiagramRenderResponse } from '@repo/domain/artifacts'
import { describe, expect, it, vi } from 'vitest'

import type { McpTurnAccess } from '../access/mcp-access.ts'
import {
  diagramBlocksOf,
  McpArtifactsService,
  type McpArtifactsStore,
  type McpDiagramRenderer,
  type McpKeptDiagram,
} from './artifacts-service.ts'

// The diagrams a write of the agent gave its sections, drawn at once and told in the answer of
// `raditi_artifact_edit` (docs/plan/113-document-diagrams.md, СД11): drawn, failed with its line,
// not drawn in time told apart (СД5), kept without a draw, at most five a call, nothing without the
// worker, nothing past a thrown draw — and nothing of a draw kept: the text is not checked yet.

const scope = {
  keyId: '01960000-0000-7000-8000-000000000031',
  taskId: '01960000-0000-7000-8000-000000000032',
  workspaceId: '01960000-0000-7000-8000-000000000033',
  sessionId: 'synthetic',
  turn: 4,
  firstEpoch: 1,
  epoch: 1,
  requirements: { repository: false, browser: false },
} satisfies McpTurnAccess
const artifactId = '01960000-0000-7000-8000-0000000000aa'
/** The workspace of the artifact: a chat may write into one of another workspace (88.17). */
const artifactWorkspace = '01960000-0000-7000-8000-0000000000bb'
const news = {
  seq: 9,
  changedSinceYourRead: { count: 0, blocks: [], more: false },
  refusedSinceYourRead: [],
}

const mermaid = (body: string) => `\`\`\`mermaid\n${body}\n\`\`\``
const plantuml = (body: string) => `\`\`\`plantuml\n${body}\n\`\`\``
const drawn: ArtifactDiagramRenderResponse = {
  ok: true,
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>',
  width: 10,
  height: 10,
  type: 'flowchart-v2',
}
const parseError: ArtifactDiagramRenderResponse = {
  ok: false,
  reason: 'parse',
  line: 2,
  message: 'Parse error on line 2: Expecting SQE, got PE',
}
const timedOut: ArtifactDiagramRenderResponse = {
  ok: false,
  reason: 'timeout',
  line: null,
  message: 'The diagram took longer than 10000 ms',
}

type S = McpArtifactsStore

/** The store of a document whose sections hold these texts, as the chat reads them. */
function storeOf(
  sections: Record<string, string>,
  kept: (source: string) => McpKeptDiagram | null = () => null,
) {
  const store = {
    access: vi.fn<S['access']>(async () => ({ role: 'owner', personal: true, linked: true })),
    readOther: vi.fn<S['readOther']>(async () => false),
    apply: vi.fn<S['apply']>(async (batch) => ({
      artifactId,
      seq: 9,
      blocks: batch.ops.flatMap((op) =>
        'block' in op && op.block ? [{ key: op.block, rev: 2, state: 'checking' }] : [],
      ),
      title: null,
      repeated: false,
    })),
    news: vi.fn<S['news']>(async () => news),
    revision: vi.fn<S['revision']>(async () => 3),
    feed: vi.fn<S['feed']>(async () => undefined),
    read: vi.fn<S['read']>(async () => ({
      id: artifactId,
      kind: 'document',
      title: 'Процессы',
      seq: 9,
      version: 1,
      blocks: Object.entries(sections).map(([key, content]) => ({
        key,
        kind: 'section',
        parent: null,
        rev: 1,
        content,
        props: { heading: key },
        checking: false,
        hold: null,
      })),
    })),
    lastRev: vi.fn<S['lastRev']>(async () => 1),
    sectionTexts: vi.fn<S['sectionTexts']>(async (_actor, _artifactId, blocks) => ({
      workspaceId: artifactWorkspace,
      texts: Object.entries(sections)
        .filter(([block]) => blocks.includes(block))
        .map(([block, text]) => ({ block, text })),
    })),
    keptDiagrams: vi.fn<S['keptDiagrams']>(async (_workspaceId, diagrams) =>
      diagrams.map((diagram) => kept(diagram.source)),
    ),
    // A trap: the store of mcp no longer writes the cache, and the drawing must not try to — what
    // it draws is the chat's own text before the check (Ар19, СД11).
    saveDiagram: vi.fn(async () => undefined),
  }
  return store
}

function serviceOf(
  store: ReturnType<typeof storeOf>,
  diagram: McpDiagramRenderer | null,
  now: () => number = () => 0,
) {
  return new McpArtifactsService({
    store: store as unknown as McpArtifactsStore,
    diagram,
    now,
  })
}

const replace = (block: string, content: string) => ({
  artifactId,
  opId: `w-${block}`,
  ops: [{ op: 'replace' as const, block, ifRev: 1, content }],
})

/** The value of an answer that went well. */
function valueOf(answer: Awaited<ReturnType<McpArtifactsService['edit']>>) {
  if (!answer.ok) throw new Error(`refused: ${answer.code} ${answer.message}`)
  return answer.value as Record<string, unknown>
}

describe('the diagrams a write gave a section (plan 113, СД11)', () => {
  it('draws a new diagram on the page of the artifact’s workspace and says it is drawn', async () => {
    const text = `Как идёт заказ:\n\n${mermaid('flowchart LR\n  A --> B')}\n`
    const store = storeOf({ flow: text })
    const draw = vi.fn<McpDiagramRenderer>(async () => drawn)
    const value = valueOf(await serviceOf(store, draw).edit(scope, replace('flow', text)))
    expect(draw).toHaveBeenCalledWith({
      workspaceId: artifactWorkspace,
      engine: 'mermaid',
      source: 'flowchart LR\n  A --> B',
    })
    expect(value.diagrams).toEqual([{ block: 'flow', index: 0, drawn: true }])
    // The answer of the write keeps its news, and the tab heard of it before the drawing.
    expect(value).toMatchObject({ seq: 9, refusedSinceYourRead: [] })
    expect(store.feed).toHaveBeenCalledBefore(draw)
  })

  it('names the line and the words of a diagram that does not parse, by its place in the section', async () => {
    const text = `${mermaid('flowchart LR\n  A --> B')}\n\nИ ещё:\n\n${plantuml('Alice -> Bob(')}`
    const store = storeOf({ flow: text })
    const draw = vi.fn<McpDiagramRenderer>(async (request) =>
      request.engine === 'plantuml' ? parseError : drawn,
    )
    const value = valueOf(await serviceOf(store, draw).edit(scope, replace('flow', text)))
    expect(value.diagrams).toEqual([
      { block: 'flow', index: 0, drawn: true },
      {
        block: 'flow',
        index: 1,
        drawn: false,
        line: 2,
        error: 'Parse error on line 2: Expecting SQE, got PE',
      },
    ])
  })

  it('keeps nothing it drew, a picture or an error: the text is not checked yet (СД11, rule 2)', async () => {
    // A value of a variable in a label: the end-of-turn check refuses this write (Ар19), and no
    // picture or error quoting it may stay in `chat_diagram_renders` after that.
    const secret = 'flowchart LR\n  App --> DB[(postgres://app:S3cr3tValue@db:5432)]'
    const broken = 'flowchart LR\n  App --> DB[(postgres://app:S3cr3tValue@db'
    const text = `${mermaid(secret)}\n\n${mermaid(broken)}`
    const store = storeOf({ flow: text })
    const draw = vi.fn<McpDiagramRenderer>(async (request) =>
      request.source === secret
        ? drawn
        : { ...parseError, message: `Parse error on line 2: ${broken.split('\n')[1]}` },
    )
    const value = valueOf(await serviceOf(store, draw).edit(scope, replace('flow', text)))
    expect(draw).toHaveBeenCalledTimes(2)
    expect(value.diagrams).toEqual([
      { block: 'flow', index: 0, drawn: true },
      {
        block: 'flow',
        index: 1,
        drawn: false,
        line: 2,
        error: `Parse error on line 2: ${broken.split('\n')[1]}`,
      },
    ])
    // The outcome goes back to the agent only; the cache is only read.
    expect(store.saveDiagram).not.toHaveBeenCalled()
    expect(store.keptDiagrams).toHaveBeenCalledTimes(1)
  })

  it('answers a kept picture or error without drawing it again', async () => {
    const text = `${mermaid('flowchart LR\n  A --> B')}\n\n${mermaid('flowchart LR\n  A -->')}`
    const store = storeOf({ flow: text }, (source) =>
      source.endsWith('B')
        ? { ok: true }
        : { ok: false, line: 2, message: 'Parse error on line 2' },
    )
    const draw = vi.fn<McpDiagramRenderer>(async () => drawn)
    const value = valueOf(await serviceOf(store, draw).edit(scope, replace('flow', text)))
    expect(draw).not.toHaveBeenCalled()
    expect(store.keptDiagrams).toHaveBeenCalledWith(artifactWorkspace, [
      { engine: 'mermaid', source: 'flowchart LR\n  A --> B' },
      { engine: 'mermaid', source: 'flowchart LR\n  A -->' },
    ])
    expect(value.diagrams).toEqual([
      { block: 'flow', index: 0, drawn: true },
      { block: 'flow', index: 1, drawn: false, line: 2, error: 'Parse error on line 2' },
    ])
  })

  it(`tells of at most ${diagramLimits.perWrite} diagrams a call, in the order of the document`, async () => {
    const many = (from: number) =>
      Array.from({ length: 4 }, (_, at) => mermaid(`flowchart LR\n  A${from + at} --> B`)).join(
        '\n\n',
      )
    const store = storeOf({ one: many(0), two: many(10) })
    const draw = vi.fn<McpDiagramRenderer>(async () => drawn)
    const value = valueOf(
      await serviceOf(store, draw).edit(scope, {
        artifactId,
        opId: 'both',
        ops: [
          { op: 'replace', block: 'two', ifRev: 1, content: many(10) },
          { op: 'replace', block: 'one', ifRev: 1, content: many(0) },
        ],
      }),
    )
    expect(draw).toHaveBeenCalledTimes(diagramLimits.perWrite)
    expect(value.diagrams).toEqual([
      { block: 'one', index: 0, drawn: true },
      { block: 'one', index: 1, drawn: true },
      { block: 'one', index: 2, drawn: true },
      { block: 'one', index: 3, drawn: true },
      { block: 'two', index: 0, drawn: true },
    ])
  })

  it('says nothing of diagrams where no browser worker is configured, and reads nothing', async () => {
    const text = mermaid('flowchart LR\n  A --> B')
    const store = storeOf({ flow: text })
    const value = valueOf(await serviceOf(store, null).edit(scope, replace('flow', text)))
    expect(value).not.toHaveProperty('diagrams')
    expect(store.sectionTexts).not.toHaveBeenCalled()
    expect(store.keptDiagrams).not.toHaveBeenCalled()
  })

  it('stops drawing at a draw that throws, and lists only what it reached', async () => {
    const text = [1, 2, 3].map((n) => mermaid(`flowchart LR\n  A${n} --> B`)).join('\n\n')
    const store = storeOf({ flow: text })
    const draw = vi
      .fn<McpDiagramRenderer>()
      .mockResolvedValueOnce(drawn)
      .mockRejectedValueOnce(new Error('RENDER_BUSY'))
      .mockResolvedValue(drawn)
    const value = valueOf(await serviceOf(store, draw).edit(scope, replace('flow', text)))
    expect(draw).toHaveBeenCalledTimes(2)
    expect(value.diagrams).toEqual([{ block: 'flow', index: 0, drawn: true }])
  })

  it('gives no `diagrams` at all when the first draw throws: the write itself stands', async () => {
    const text = mermaid('flowchart LR\n  A --> B')
    const store = storeOf({ flow: text })
    const draw = vi.fn<McpDiagramRenderer>(async () => {
      throw new Error('worker down')
    })
    const answer = await serviceOf(store, draw).edit(scope, replace('flow', text))
    expect(answer.ok).toBe(true)
    expect(valueOf(answer)).not.toHaveProperty('diagrams')
    expect(valueOf(answer)).toMatchObject({ seq: 9 })
  })

  it('tells a timeout apart as `later`, with no error the agent would fix (СД5, СД11)', async () => {
    const text = `${mermaid('flowchart LR\n  A --> B')}\n\n${mermaid('flowchart LR\n  A -->')}`
    const store = storeOf({ flow: text })
    const draw = vi.fn<McpDiagramRenderer>(async (request) =>
      request.source.endsWith('B') ? timedOut : parseError,
    )
    const value = valueOf(await serviceOf(store, draw).edit(scope, replace('flow', text)))
    // The instructions say: an entry with an `error` is fixed and written again, one `later` is
    // not — the text of a diagram that only was not drawn in time may be right.
    expect(value.diagrams).toEqual([
      { block: 'flow', index: 0, drawn: false, later: true },
      {
        block: 'flow',
        index: 1,
        drawn: false,
        line: 2,
        error: 'Parse error on line 2: Expecting SQE, got PE',
      },
    ])
  })

  it('starts no draw past its time: what it did not reach is not listed', async () => {
    const text = [1, 2].map((n) => mermaid(`flowchart LR\n  A${n} --> B`)).join('\n\n')
    const store = storeOf({ flow: text })
    let clock = 0
    const draw = vi.fn<McpDiagramRenderer>(async () => {
      clock += 20_000
      return drawn
    })
    const value = valueOf(
      await serviceOf(store, draw, () => clock).edit(scope, replace('flow', text)),
    )
    expect(draw).toHaveBeenCalledTimes(1)
    expect(value.diagrams).toEqual([{ block: 'flow', index: 0, drawn: true }])
  })

  it('draws the same text of a call once', async () => {
    const one = mermaid('flowchart LR\n  A --> B')
    const store = storeOf({ a: one, b: `${one}\n` })
    const draw = vi.fn<McpDiagramRenderer>(async () => drawn)
    const value = valueOf(
      await serviceOf(store, draw).edit(scope, {
        artifactId,
        opId: 'same',
        ops: [
          { op: 'replace', block: 'a', ifRev: 1, content: one },
          { op: 'replace', block: 'b', ifRev: 1, content: `${one}\n` },
        ],
      }),
    )
    expect(draw).toHaveBeenCalledTimes(1)
    expect(value.diagrams).toEqual([
      { block: 'a', index: 0, drawn: true },
      { block: 'b', index: 0, drawn: true },
    ])
  })

  it('tells an empty diagram without drawing it', async () => {
    const text = '```mermaid\n\n```'
    const store = storeOf({ flow: text })
    const draw = vi.fn<McpDiagramRenderer>(async () => drawn)
    const value = valueOf(await serviceOf(store, draw).edit(scope, replace('flow', text)))
    expect(draw).not.toHaveBeenCalled()
    expect(value.diagrams).toEqual([
      { block: 'flow', index: 0, drawn: false, error: 'The diagram is empty: nothing to draw' },
    ])
  })

  it('reads nothing for a write without a diagram, and nothing of an artifact that is no document', async () => {
    const store = storeOf({ intro: 'Просто текст' })
    const draw = vi.fn<McpDiagramRenderer>(async () => drawn)
    const plain = valueOf(
      await serviceOf(store, draw).edit(scope, replace('intro', 'Просто текст')),
    )
    expect(plain).not.toHaveProperty('diagrams')
    expect(store.sectionTexts).not.toHaveBeenCalled()
    // A canvas: the store answers null, and nothing is drawn.
    store.sectionTexts.mockResolvedValueOnce(null)
    const canvas = valueOf(
      await serviceOf(store, draw).edit(scope, {
        artifactId,
        opId: 'c1',
        ops: [{ op: 'edit', block: 'home-html', find: '<h1>', replace: '<h2>' }],
      }),
    )
    expect(canvas).not.toHaveProperty('diagrams')
    expect(draw).not.toHaveBeenCalled()
  })

  it('tells the diagrams of a section written by doc_section_write too', async () => {
    const markdown = mermaid('sequenceDiagram\n  Клиент->>Сайт: Заказ')
    const store = storeOf({ flow: markdown })
    const draw = vi.fn<McpDiagramRenderer>(async () => drawn)
    const answer = await serviceOf(store, draw).docWrite(scope, {
      docId: artifactId,
      id: 'flow',
      heading: 'Как идёт заказ',
      markdown,
    })
    expect(valueOf(answer)).toMatchObject({
      written: true,
      diagrams: [{ block: 'flow', index: 0, drawn: true }],
    })
    expect(store.sectionTexts).toHaveBeenCalledWith(
      { kind: 'agent', taskId: scope.taskId, turnNo: scope.turn },
      artifactId,
      ['flow'],
    )
  })
})

describe('the blocks of a batch whose text may hold a diagram (СД11)', () => {
  const flow = mermaid('flowchart LR\n  A --> B')

  it('takes an insert or a replace with a diagram, and any edit by quote', () => {
    expect(
      diagramBlocksOf(
        [
          { op: 'replace', block: 'a', ifRev: 1, content: flow },
          { op: 'replace', block: 'b', ifRev: 1, content: 'Текст без схемы' },
          { op: 'insert', block: 'c', after: 'a', kind: 'section', content: flow },
          { op: 'edit', block: 'd', find: 'A -->', replace: 'A ==>' },
          { op: 'move', block: 'e', ifRev: 1, after: null },
          { op: 'props', block: 'f', props: { heading: 'Схема' } },
          { op: 'title', title: 'Схемы' },
        ],
        { blocks: [] },
      ),
    ).toEqual(['a', 'c', 'd'])
  })

  it('finds an insert the server named in the answer of the batch, never a deleted block', () => {
    expect(
      diagramBlocksOf(
        [
          { op: 'insert', after: null, kind: 'section', content: flow },
          { op: 'delete', block: 'old', ifRev: 2 },
        ],
        {
          blocks: [
            { key: 'b1x2y3', rev: 1, state: 'checking' },
            { key: 'old', rev: 3, state: 'deleted' },
          ],
        },
      ),
    ).toEqual(['b1x2y3'])
  })

  it('takes nothing of a batch without a diagram', () => {
    expect(
      diagramBlocksOf([{ op: 'replace', block: 'a', ifRev: 1, content: 'Текст' }], null),
    ).toEqual([])
  })
})
